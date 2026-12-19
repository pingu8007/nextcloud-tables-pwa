// Sync engine: refresh the navigation and download rows of selected tables/views.
// Edits are not queued: they go to the server directly (edit.ts) and need a connection.
// Runs in windows and in the service worker; one sync per account at a time (Web Locks).
import { localNetworkState, serverAddressSpace } from './local-network'
import { HttpError, NetworkError, isAuthError, ownUserIdFromTables, rawRequest, tableToNode, toStoredRow, viewToNode, type ApiRow, type ApiTable, type ApiView } from './api'
import { clientFor, markAuthError } from './auth'
import { emit } from './bus'
import { getAccount, getAccounts, getColumns, getNode, getNodes, nodeKey, patchAccount, purgeAccount, reqP, tx } from './db'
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
      // A server known to be on the local network while access has not been asked for yet:
      // a request without a user action may be refused without a prompt (and a service
      // worker cannot prompt at all), so leave it to the notice's button.
      const space = serverAddressSpace(acc.server)
      if (space && await localNetworkState(space) === 'prompt') throw new NetworkError('local network access not granted yet')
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
      emit({ type: 'sync', acc: acc.id, running: false, error: msg, unreachable: e instanceof NetworkError })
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
  let tables: ApiTable[] = []
  let views: ApiView[] = []
  let viaOcs = false
  let ocsBlocked = false

  if (acc.ocsAvailable !== false || Date.now() - (acc.ocsCheckedAt ?? 0) > OCS_RETRY_MS) {
    const r = await api.ocsInit()
    if (r.status === 'ok') {
      tables = r.tables; views = r.views; viaOcs = true
      await patchAccount(acc.id, { ocsAvailable: true, ocsCheckedAt: Date.now() })
    } else if (r.status === 'unavailable') {
      ocsBlocked = true
    } // 'transient': keep the current flag, use API v1 this time
  }
  if (!viaOcs) {
    tables = await api.listTables()
    // API v1 answered, so the server is reachable and OCS really is unavailable
    // (no CORS, or not offered); a failure while offline does not get this far
    if (ocsBlocked) await patchAccount(acc.id, { ocsAvailable: false, ocsCheckedAt: Date.now() })
  }
  // app password: the login name may differ from the user id; learn it when possible
  if (acc.authType === 'apppassword') {
    const uid = ownUserIdFromTables(tables)
    if (uid && uid !== acc.userId) {
      await patchAccount(acc.id, { userId: uid })
      acc.userId = uid
    }
  }

  const affectedTables = new Set<number>()
  // read and write the node list in one transaction, so a pin set meanwhile in another
  // tab (NodeMeta.offline) is not overwritten with an older copy
  await tx(['nodes', 'columns', 'members'], 'readwrite', async (t) => {
    const store = t.objectStore('nodes')
    const prevList = await reqP(store.index('acc').getAll(acc.id) as IDBRequest<NodeMeta[]>)
    const prev = new Map(prevList.map((n) => [n.key, n]))
    const next: NodeMeta[] = []
    for (const tb of tables) {
      next.push(tableToNode(acc.id, acc.userId, tb, prev.get(nodeKey(acc.id, 'table', tb.id))))
      for (const v of tb.views ?? []) next.push(viewToNode(acc.id, acc.userId, v, prev.get(nodeKey(acc.id, 'view', v.id))))
    }
    for (const v of views) {
      const k = nodeKey(acc.id, 'view', v.id)
      if (!next.some((n) => n.key === k)) next.push(viewToNode(acc.id, acc.userId, v, prev.get(k)))
    }
    const nextKeys = new Set(next.map((n) => n.key))
    for (const n of next) store.put(n)
    for (const n of prevList) {
      if (nextKeys.has(n.key)) continue
      // Without OCS, views shared directly with the user are not listed by API v1;
      // keep such views if we had them, they are still reachable by id.
      if (n.type === 'view' && !viaOcs && !nextKeys.has(nodeKey(acc.id, 'table', n.tableId))) continue
      store.delete(n.key)
      t.objectStore('columns').delete(n.key)
      t.objectStore('members').delete(n.key)
      affectedTables.add(n.tableId)
    }
  })
  // rows still needed by remaining views are kept (we hold the sync lock here)
  for (const tableId of affectedTables) await gcTable(acc.id, tableId)
  emit({ type: 'nodes', acc: acc.id })
}

/** Add a view by id (for views shared directly with the user when OCS is unavailable). */
export async function addViewById(acc: Account, viewId: number) {
  const v = await clientFor(acc).getView(viewId)
  const node = viewToNode(acc.id, acc.userId, v, await getNode(nodeKey(acc.id, 'view', v.id)))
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
    // a view's rows carry only its columns; other cached cells of the row are kept
    const viewColumnIds = node.type === 'view' ? new Set(columns.map((c) => c.id)) : null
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
      await writeRows(acc.id, fresh, viewColumnIds)
      for (const r of fresh) seen.push(r.id)
      emit({ type: 'sync', acc: acc.id, running: true, progress: `${node.title} ${seen.length}` })
      if (page.length < PAGE) break
    }
    // a row seen twice when pages shifted (e.g. a view sorted by a column that changed)
    const unique = [...new Set(seen)]
    await tx(['columns', 'members', 'nodes', 'rows'], 'readwrite', async (t) => {
      t.objectStore('columns').put({ key: node.key, columns } satisfies NodeColumns)
      if (node.type === 'view') {
        // pages shifted: rows may have been skipped, so keep the ones we had as well
        const prevIds = complete ? [] :
          (await reqP(t.objectStore('members').get(node.key) as IDBRequest<ViewMembership | undefined>))?.rowIds ?? []
        const ids = complete ? unique : [...new Set([...unique, ...prevIds])]
        t.objectStore('members').put({ key: node.key, rowIds: ids } satisfies ViewMembership)
      } else if (complete) {
        // rows deleted on the server
        const keep = new Set(unique)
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
        cur.rowsCount = unique.length
        delete cur.syncError
        t.objectStore('nodes').put(cur)
      }
    })
    if (node.type === 'view' && complete) await gcTable(acc.id, node.tableId)
    emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
    emit({ type: 'nodes', acc: acc.id })
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
      const syncError = describeError(e)
      await tx('nodes', 'readwrite', async (t) => {
        const cur = await reqP(t.objectStore('nodes').get(node.key) as IDBRequest<NodeMeta | undefined>)
        if (cur) { cur.syncError = syncError; t.objectStore('nodes').put(cur) }
      })
      emit({ type: 'nodes', acc: acc.id })
      return
    }
    throw e
  }
}

/**
 * Store server rows. With `partialColumns` (a view's columns), the row carries only those:
 * keep the other cells already cached (from the table) so the table screen does not lose
 * them; they may be older until the table itself is pulled again. A column of the set that
 * is missing from the row was cleared (Tables omits empty user/group cells) and is dropped.
 */
async function writeRows(acc: string, page: ApiRow[], partialColumns: Set<number> | null) {
  if (page.length === 0) return
  await tx('rows', 'readwrite', async (t) => {
    const store = t.objectStore('rows')
    for (const r of page) {
      const row = toStoredRow(acc, r)
      if (partialColumns) {
        const prev = await reqP(store.get(row.k) as IDBRequest<StoredRow | undefined>)
        if (prev) row.cells = mergeCells(prev.cells, row.cells, partialColumns)
      }
      store.put(row)
    }
  })
}

/** Cells of `fresh` for the columns in `answered`; other columns from `prev`. */
export function mergeCells(prev: StoredRow['cells'], fresh: StoredRow['cells'], answered: Set<number>): StoredRow['cells'] {
  const out: StoredRow['cells'] = {}
  for (const [k, v] of Object.entries(prev)) if (!answered.has(Number(k))) out[Number(k)] = v
  return Object.assign(out, fresh)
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
    await tx(['columns', 'members', 'nodes'], 'readwrite', async (t) => {
      t.objectStore('columns').delete(node.key)
      t.objectStore('members').delete(node.key)
      // not cached any more: the next open downloads it again
      const cur = await reqP(t.objectStore('nodes').get(node.key) as IDBRequest<NodeMeta | undefined>)
      if (cur) { delete cur.lastSyncedAt; t.objectStore('nodes').put(cur) }
    })
    // keeps rows that other cached views of the table still reference
    await gcTable(node.acc, node.tableId)
  })
  emit({ type: 'rows', acc: node.acc, tableId: node.tableId })
}

/** Remove an account and its cache; waits for a running sync so it cannot write the data back. */
export async function removeAccount(accId: string) {
  await withSyncLock(accId, true, () => purgeAccount(accId))
  emit({ type: 'accounts' })
}
