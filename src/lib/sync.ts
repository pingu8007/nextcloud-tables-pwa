// Sync engine: refresh the navigation and download rows of selected tables/views.
// Edits are not queued: they go to the server directly (edit.ts) and need a connection.
// Runs in windows and in the service worker; one sync per account at a time (Web Locks).
import { HttpError, NetworkError, isAuthError, rawRequest, tableToNode, toStoredRow, viewToNode, type ApiRow, type ApiTable, type ApiView } from './api'
import { clientFor, markAuthError } from './auth'
import { emit } from './bus'
import { getAccount, getAccounts, getColumns, getNode, getNodes, nodeKey, patchAccount, reqP, tx } from './db'
import type { Account, NodeColumns, NodeMeta, StoredRow, ViewMembership } from './types'

const PAGE = 500
const OCS_RETRY_MS = 24 * 3600_000

export interface SyncOptions {
  /** refresh the table/view list */
  nav?: boolean
  /** node keys to pull; 'offline' = all nodes pinned for offline use */
  pull?: string[] | 'offline'
  /**
   * Wait for a sync already running for the account instead of skipping.
   * Use for pulls the user asked for (opening a table, the refresh button);
   * background syncs skip so they never pile up.
   */
  wait?: boolean
}

/** The account's sync lock; also taken by anything that deletes cached rows. */
export const syncLockName = (accId: string) => `nct-sync:${accId}`

export async function withSyncLock<T>(accId: string, wait: boolean, fn: () => Promise<T>): Promise<T | undefined> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    if (wait) return navigator.locks.request(syncLockName(accId), fn) as Promise<T>
    return navigator.locks.request(syncLockName(accId), { ifAvailable: true }, async (lock) => (lock ? fn() : undefined)) as Promise<T | undefined>
  }
  return fn()
}

/** Background sync of all accounts. Rejects if any account failed, so a browser retry can be scheduled. */
export async function syncAll(opts: SyncOptions) {
  const accounts = await getAccounts()
  let failed: unknown = null
  for (const a of accounts) {
    if (a.authError) continue
    try { await syncAccount(a.id, opts) } catch (e) { failed = e }
  }
  if (failed) throw failed
}

export async function syncAccount(accId: string, opts: SyncOptions): Promise<void> {
  await withSyncLock(accId, !!opts.wait, async () => {
    const acc = await getAccount(accId)
    if (!acc || acc.authError) return
    emit({ type: 'sync', acc: acc.id, running: true })
    try {
      if (acc.authType === 'session') await assertSessionUser(acc)
      if (opts.nav) await refreshNav(acc)
      const keys = opts.pull === 'offline'
        ? (await getNodes(acc.id)).filter((n) => n.offline).map((n) => n.key)
        : opts.pull ?? []
      for (const k of new Set(keys)) {
        const node = await getNode(k)
        if (node) await pullNode(acc, node)
      }
      emit({ type: 'sync', acc: acc.id, running: false })
    } catch (e) {
      const msg = describeError(e)
      if (isAuthError(e)) await markAuthError(acc, acc.authType === 'session' ? 'Nextcloud 登入已失效，請重新登入' : '認證失敗，請重新登入')
      emit({ type: 'sync', acc: acc.id, running: false, error: msg })
      throw e
    }
  })
}

/**
 * Nextcloud app build: cookies decide who the request runs as. Make sure that is
 * still the account whose cache we are about to update.
 */
export async function assertSessionUser(acc: Account) {
  const r = await rawRequest(acc.server, '', '', '/ocs/v2.php/cloud/user?format=json', { timeoutMs: 15000 }, {}, true) as
    { ocs: { data: { id: string } } }
  if (r.ocs.data.id !== acc.userId) throw new HttpError(401, `logged in as another user (${r.ocs.data.id})`)
}

export function describeError(e: unknown): string {
  if (e instanceof NetworkError) return '無法連線到伺服器'
  if (e instanceof HttpError) return `${e.status} ${e.message}`
  return (e as Error)?.message ?? String(e)
}

// ---------------- navigation ----------------

export async function refreshNav(acc: Account) {
  const api = clientFor(acc)
  let tables: ApiTable[]
  let views: ApiView[] = []
  let viaOcs = false

  const lastTry = acc.ocsCheckedAt ?? 0
  if (acc.ocsAvailable !== false || Date.now() - lastTry > OCS_RETRY_MS) {
    const r = await api.ocsInit()
    await patchAccount(acc.id, { ocsAvailable: !!r, ocsCheckedAt: Date.now() })
    if (r) { tables = r.tables; views = r.views; viaOcs = true }
  }
  if (!viaOcs) tables = await api.listTables()

  const prev = new Map((await getNodes(acc.id)).map((n) => [n.key, n]))
  const next: NodeMeta[] = []
  for (const t of tables!) {
    next.push(tableToNode(acc.id, t, prev.get(nodeKey(acc.id, 'table', t.id))))
    for (const v of t.views ?? []) next.push(viewToNode(acc.id, v, prev.get(nodeKey(acc.id, 'view', v.id))))
  }
  for (const v of views) {
    const k = nodeKey(acc.id, 'view', v.id)
    if (!next.some((n) => n.key === k)) next.push(viewToNode(acc.id, v, prev.get(k)))
  }
  const nextKeys = new Set(next.map((n) => n.key))
  const removed = [...prev.values()].filter((n) => !nextKeys.has(n.key))

  await tx(['nodes', 'columns', 'members', 'rows'], 'readwrite', async (t) => {
    for (const n of next) t.objectStore('nodes').put(n)
    for (const n of removed) {
      // Without OCS, views shared directly with the user are not listed by API v1;
      // keep such views if we had them, they are still reachable by id.
      if (n.type === 'view' && !viaOcs && !nextKeys.has(nodeKey(acc.id, 'table', n.tableId))) continue
      t.objectStore('nodes').delete(n.key)
      t.objectStore('columns').delete(n.key)
      t.objectStore('members').delete(n.key)
      if (n.type === 'table') {
        const range = IDBKeyRange.bound(`${acc.id}|${n.tableId}|`, `${acc.id}|${n.tableId}|￿`)
        t.objectStore('rows').delete(range)
      }
    }
  })
  emit({ type: 'nodes', acc: acc.id })
}

/** Add a view by id (for views shared directly with the user when OCS is unavailable). */
export async function addViewById(acc: Account, viewId: number) {
  const v = await clientFor(acc).getView(viewId)
  const node = viewToNode(acc.id, v, await getNode(nodeKey(acc.id, 'view', v.id)))
  await tx('nodes', 'readwrite', (t) => reqP(t.objectStore('nodes').put(node)))
  emit({ type: 'nodes', acc: acc.id })
  return node
}

// ---------------- pull ----------------

export async function pullNode(acc: Account, node: NodeMeta) {
  const api = clientFor(acc)
  emit({ type: 'sync', acc: acc.id, running: true, progress: node.title })
  try {
    const columns = node.type === 'table' ? await api.tableColumns(node.id) : await api.viewColumns(node.id)
    const seen: number[] = []
    // Pages overlap by one row (rows come ordered by id). If a page does not start with
    // the previous page's last row, rows moved between requests (e.g. deleted on the
    // server) and one may have been skipped: then nothing is deleted locally this time.
    let complete = true
    for (let offset = 0; ; offset += PAGE - 1) {
      const page: ApiRow[] = node.type === 'table'
        ? await api.tableRows(node.id, PAGE, offset)
        : await api.viewRows(node.id, PAGE, offset)
      let fresh = page
      if (offset > 0) {
        if (page.length === 0 || page[0].id !== seen[seen.length - 1]) complete = false
        else fresh = page.slice(1)
      }
      await writeRows(acc.id, fresh, node.type === 'view')
      for (const r of fresh) seen.push(r.id)
      emit({ type: 'sync', acc: acc.id, running: true, progress: `${node.title} ${seen.length}` })
      if (page.length < PAGE) break
    }
    await tx(['columns', 'members', 'nodes', 'rows'], 'readwrite', async (t) => {
      t.objectStore('columns').put({ key: node.key, columns } satisfies NodeColumns)
      if (node.type === 'view') {
        t.objectStore('members').put({ key: node.key, rowIds: seen } satisfies ViewMembership)
      } else if (complete) {
        // rows deleted on the server
        const keep = new Set(seen)
        const store = t.objectStore('rows')
        const ids = await reqP(store.index('table').getAllKeys([acc.id, node.id]))
        for (const k of ids) {
          const id = Number(String(k).split('|').pop())
          if (!keep.has(id)) store.delete(k)
        }
      }
      const cur = await reqP(t.objectStore('nodes').get(node.key) as IDBRequest<NodeMeta | undefined>)
      if (cur) {
        cur.lastSyncedAt = Date.now()
        cur.rowsCount = seen.length
        delete cur.syncError
        t.objectStore('nodes').put(cur)
      }
    })
    if (node.type === 'view') await gcTable(acc.id, node.tableId)
    emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
    emit({ type: 'nodes', acc: acc.id })
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
      const cur = await getNode(node.key)
      if (cur) {
        cur.syncError = describeError(e)
        await tx('nodes', 'readwrite', (t) => reqP(t.objectStore('nodes').put(cur)))
        emit({ type: 'nodes', acc: acc.id })
      }
      return
    }
    throw e
  }
}

/**
 * Store server rows. View rows carry only the view's columns: keep the other cells
 * already cached (from the table), so the table screen does not lose them. They may be
 * older than the view's cells until the table itself is pulled again.
 */
async function writeRows(acc: string, page: ApiRow[], merge: boolean) {
  if (page.length === 0) return
  await tx('rows', 'readwrite', async (t) => {
    const store = t.objectStore('rows')
    for (const r of page) {
      const row = toStoredRow(acc, r)
      if (merge) {
        const prev = await reqP(store.get(row.k) as IDBRequest<StoredRow | undefined>)
        if (prev) row.cells = { ...prev.cells, ...row.cells }
      }
      store.put(row)
    }
  })
}

/** Drop rows of a table that no cached node references any more. Call under the sync lock. */
export async function gcTable(acc: string, tableId: number) {
  const nodes = (await getNodes(acc)).filter((n) => n.tableId === tableId)
  const tableNode = nodes.find((n) => n.type === 'table')
  if (tableNode && (await getColumns(tableNode.key))) return // full table cached
  await tx(['members', 'rows'], 'readwrite', async (t) => {
    const keep = new Set<number>()
    for (const n of nodes) {
      if (n.type !== 'view') continue
      const m = await reqP(t.objectStore('members').get(n.key) as IDBRequest<ViewMembership | undefined>)
      m?.rowIds.forEach((id) => keep.add(id))
    }
    const store = t.objectStore('rows')
    const keys = await reqP(store.index('table').getAllKeys([acc, tableId]))
    for (const k of keys) {
      if (!keep.has(Number(String(k).split('|').pop()))) store.delete(k)
    }
  })
}

/**
 * Forget the cached rows of a node (frees storage). Waits for a running sync of the
 * account, so it cannot delete pages of a download in progress.
 */
export async function evictNode(node: NodeMeta) {
  await withSyncLock(node.acc, true, async () => {
    await tx(['columns', 'members'], 'readwrite', (t) => {
      t.objectStore('columns').delete(node.key)
      t.objectStore('members').delete(node.key)
    })
    // keeps rows that other cached views of the table still reference
    await gcTable(node.acc, node.tableId)
  })
  emit({ type: 'rows', acc: node.acc, tableId: node.tableId })
}
