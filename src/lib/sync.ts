// Sync engine: push queued edits, refresh navigation, pull rows of selected nodes.
// Runs in windows and in the service worker; one sync per account at a time (Web Locks).
import { HttpError, NetworkError, isAuthError, rawRequest, tableToNode, toStoredRow, viewToNode, type ApiRow, type ApiTable, type ApiView } from './api'
import { clientFor, markAuthError } from './auth'
import { emit } from './bus'
import {
  getAccount, getAccounts, getColumns, getNode, getNodes, getOpsForAccount, nodeKey, putAccount, reqP, rowKey, tx,
} from './db'
import { sameValue, toApiValue } from './values'
import type { Account, Column, CreateOp, NodeColumns, NodeMeta, Op, StoredRow, UpdateOp, ViewMembership } from './types'

const PAGE = 500
const OCS_RETRY_MS = 24 * 3600_000

export interface SyncOptions {
  /** refresh the table/view list */
  nav?: boolean
  /** node keys to pull; 'offline' = all nodes pinned for offline use */
  pull?: string[] | 'offline'
  /** only push the outbox */
  pushOnly?: boolean
}

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(name, { ifAvailable: true }, async (lock) => (lock ? fn() : undefined)) as Promise<T | undefined>
  }
  return fn()
}

export async function syncAll(opts: SyncOptions) {
  const accounts = await getAccounts()
  for (const a of accounts) {
    if (a.authError) continue
    try { await syncAccount(a.id, opts) } catch { /* reported via bus */ }
  }
}

export async function syncAccount(accId: string, opts: SyncOptions): Promise<void> {
  let again = false
  await withLock(`nct-sync:${accId}`, async () => {
    const acc = await getAccount(accId)
    if (!acc || acc.authError) return
    emit({ type: 'sync', acc: acc.id, running: true })
    try {
      if (acc.authType === 'session') await assertSessionUser(acc)
      const pushed = await pushOutbox(acc)
      if (!opts.pushOnly) {
        if (opts.nav) await refreshNav(acc)
        const keys = new Set<string>(opts.pull === 'offline'
          ? (await getNodes(acc.id)).filter((n) => n.offline).map((n) => n.key)
          : opts.pull ?? [])
        // nodes touched by pushed edits get refreshed too
        for (const k of pushed) keys.add(k)
        for (const k of keys) {
          const node = await getNode(k)
          if (node) await pullNode(acc, node)
        }
      } else {
        for (const k of pushed) {
          const node = await getNode(k)
          if (node) await pullNode(acc, node)
        }
      }
      emit({ type: 'sync', acc: acc.id, running: false })
      // edits queued while we were busy
      again = (await getOpsForAccount(acc.id)).some((o) => o.status === 'pending')
    } catch (e) {
      const msg = describeError(e)
      if (isAuthError(e)) await markAuthError(acc, acc.authType === 'session' ? 'Nextcloud 登入已失效，請重新登入' : '認證失敗，請重新登入')
      emit({ type: 'sync', acc: acc.id, running: false, error: msg })
      throw e
    }
  })
  if (again) await syncAccount(accId, { pushOnly: true })
}

/**
 * Nextcloud app build: cookies decide who the request runs as. Make sure that is
 * still the account whose data and queued edits we are about to sync.
 */
async function assertSessionUser(acc: Account) {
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

  const lastTry = (acc as Account & { ocsCheckedAt?: number }).ocsCheckedAt ?? 0
  if (acc.ocsAvailable !== false || Date.now() - lastTry > OCS_RETRY_MS) {
    const r = await api.ocsInit()
    const cur = (await getAccount(acc.id)) as Account & { ocsCheckedAt?: number }
    if (cur) {
      cur.ocsAvailable = !!r
      cur.ocsCheckedAt = Date.now()
      await putAccount(cur)
    }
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
  const pendingTables = new Set((await getOpsForAccount(acc.id)).map((o) => o.tableId))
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
      if (n.type === 'table' && !pendingTables.has(n.tableId)) {
        const range = IDBKeyRange.bound(`${acc.id}|${n.tableId}|`, `${acc.id}|${n.tableId}|\uffff`)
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
    for (let offset = 0; ; offset += PAGE) {
      const page: ApiRow[] = node.type === 'table'
        ? await api.tableRows(node.id, PAGE, offset)
        : await api.viewRows(node.id, PAGE, offset)
      await writeRows(acc.id, page, node.type === 'view')
      for (const r of page) seen.push(r.id)
      emit({ type: 'sync', acc: acc.id, running: true, progress: `${node.title} ${seen.length}` })
      if (page.length < PAGE) break
    }
    await tx(['columns', 'members', 'nodes', 'rows'], 'readwrite', async (t) => {
      t.objectStore('columns').put({ key: node.key, columns } satisfies NodeColumns)
      if (node.type === 'view') {
        t.objectStore('members').put({ key: node.key, rowIds: seen } satisfies ViewMembership)
      } else {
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

/** Store server rows; view rows may carry only a subset of the columns, so merge them. */
async function writeRows(acc: string, page: ApiRow[], merge: boolean) {
  if (page.length === 0) return
  await tx('rows', 'readwrite', async (t) => {
    const store = t.objectStore('rows')
    for (const r of page) {
      const row = toStoredRow(acc, r)
      if (merge) {
        const prev = await reqP(store.get(row.k) as IDBRequest<StoredRow | undefined>)
        if (prev && prev.lastEditAt === row.lastEditAt) row.cells = { ...prev.cells, ...row.cells }
      }
      store.put(row)
    }
  })
}

/** Drop rows of a table that no synced node references any more. */
export async function gcTable(acc: string, tableId: number) {
  const nodes = (await getNodes(acc)).filter((n) => n.tableId === tableId)
  const tableNode = nodes.find((n) => n.type === 'table')
  if (tableNode && (await getColumns(tableNode.key))) return // full table cached
  await tx(['members', 'rows', 'outbox'], 'readwrite', async (t) => {
    const keep = new Set<number>()
    for (const n of nodes) {
      if (n.type !== 'view') continue
      const m = await reqP(t.objectStore('members').get(n.key) as IDBRequest<ViewMembership | undefined>)
      m?.rowIds.forEach((id) => keep.add(id))
    }
    const ops = await reqP(t.objectStore('outbox').index('table').getAll([acc, tableId]) as IDBRequest<Op[]>)
    ops.forEach((o) => keep.add(o.rowId))
    const store = t.objectStore('rows')
    const keys = await reqP(store.index('table').getAllKeys([acc, tableId]))
    for (const k of keys) {
      if (!keep.has(Number(String(k).split('|').pop()))) store.delete(k)
    }
  })
}

/** Forget cached rows of a node (unpin + free storage). */
export async function evictNode(node: NodeMeta) {
  await tx(['columns', 'members'], 'readwrite', (t) => {
    t.objectStore('columns').delete(node.key)
    t.objectStore('members').delete(node.key)
  })
  // keeps rows that other cached views of the table or queued edits still reference
  await gcTable(node.acc, node.tableId)
  emit({ type: 'rows', acc: node.acc, tableId: node.tableId })
}

// ---------------- push ----------------

async function columnsFor(acc: string, op: Op): Promise<Map<number, Column>> {
  const m = new Map<number, Column>()
  const keys = [nodeKey(acc, 'table', op.tableId)]
  if (op.viewId) keys.unshift(nodeKey(acc, 'view', op.viewId))
  for (const k of keys) {
    const nc = await getColumns(k)
    nc?.columns.forEach((c) => { if (!m.has(c.id)) m.set(c.id, c) })
  }
  return m
}

function apiData(cols: Map<number, Column>, cells: Record<number, unknown>) {
  const data: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(cells)) {
    const c = cols.get(Number(k))
    data[k] = c ? toApiValue(c, v) : v
  }
  return data
}

async function setOp(op: Op) {
  await tx('outbox', 'readwrite', (t) => reqP(t.objectStore('outbox').put(op)))
}

/** Push queued ops in order. Returns node keys whose data changed. */
export async function pushOutbox(acc: Account): Promise<Set<string>> {
  const touched = new Set<string>()
  const api = clientFor(acc)
  const seqs = (await getOpsForAccount(acc.id)).map((o) => o.seq!).sort((a, b) => a - b)
  // Ops are re-read one by one: finishing a create rewrites later ops (temp id → real id).
  // Ops still marked "inflight" come from a context that died mid-push (we hold the lock).
  const blockedRows = new Set<string>()
  let changed = false

  for (const seq of seqs) {
    const op = await tx('outbox', 'readonly', (t) => reqP(t.objectStore('outbox').get(seq) as IDBRequest<Op | undefined>))
    if (!op) continue
    const rk = `${op.tableId}|${op.rowId}`
    if (op.status === 'conflict' || op.status === 'failed') { blockedRows.add(rk); continue }
    if (blockedRows.has(rk)) continue
    op.status = 'inflight'
    await setOp(op)
    try {
      const cols = await columnsFor(acc.id, op)
      if (op.kind === 'create') {
        const r = op.viewId
          ? await api.createRowInView(op.viewId, apiData(cols, op.cells))
          : await api.createRowInTable(op.tableId, apiData(cols, op.cells))
        await finishCreate(acc.id, op, r)
      } else if (op.kind === 'update') {
        if (op.rowId < 0) { blockedRows.add(rk); op.status = 'pending'; await setOp(op); continue }
        const conflict = await checkConflict(acc, op)
        if (conflict) { blockedRows.add(rk); changed = true; continue }
        const r = await api.updateRow(op.rowId, apiData(cols, op.cells), op.viewId)
        await finishUpdate(acc.id, op, r)
      } else {
        if (op.rowId < 0) { blockedRows.add(rk); op.status = 'pending'; await setOp(op); continue }
        try {
          await api.deleteRow(op.rowId, op.viewId)
        } catch (e) {
          if (!(e instanceof HttpError && e.status === 404)) throw e
        }
        await finishDelete(acc.id, op)
      }
      changed = true
      touched.add(nodeKey(acc.id, 'table', op.tableId))
      if (op.viewId) touched.add(nodeKey(acc.id, 'view', op.viewId))
    } catch (e) {
      if (e instanceof NetworkError || isAuthError(e) || (e instanceof HttpError && e.status >= 500) ||
        (e instanceof HttpError && e.status === 429)) {
        op.status = 'pending'
        await setOp(op)
        if (changed) emit({ type: 'outbox', acc: acc.id })
        throw e // retry later
      }
      op.status = 'failed'
      op.error = describeError(e)
      await setOp(op)
      blockedRows.add(rk)
      changed = true
    }
  }
  if (changed) emit({ type: 'outbox', acc: acc.id })
  // only refresh nodes that are cached
  const result = new Set<string>()
  for (const k of touched) if (await getColumns(k)) result.add(k)
  return result
}

async function checkConflict(acc: Account, op: UpdateOp): Promise<boolean> {
  if (op.baseLastEditAt === '*') return false
  let server: StoredRow | null
  try {
    server = toStoredRow(acc.id, await clientFor(acc).getRow(op.rowId))
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) server = null
    else if (e instanceof HttpError && e.status === 403) return false // view-only share: cannot check
    else throw e
  }
  if (server && server.lastEditAt === op.baseLastEditAt) return false
  let conflict = !server
  if (server) {
    for (const k of Object.keys(op.cells)) {
      const col = Number(k)
      const sv = server.cells[col] ?? null
      if (!sameValue(sv, op.base[col]) && !sameValue(sv, op.cells[col])) { conflict = true; break }
    }
  }
  if (!conflict) return false
  op.status = 'conflict'
  op.server = server ? { cells: server.cells, lastEditAt: server.lastEditAt, lastEditBy: server.lastEditBy } : null
  op.error = server ? `${server.lastEditBy} 已於 ${server.lastEditAt} 修改此列` : '此列已在伺服器上被刪除'
  await setOp(op)
  return true
}

async function finishCreate(acc: string, op: CreateOp, r: ApiRow) {
  const row = toStoredRow(acc, r)
  await tx(['rows', 'members', 'outbox'], 'readwrite', async (t) => {
    t.objectStore('rows').put(row)
    if (op.viewId) {
      const mk = nodeKey(acc, 'view', op.viewId)
      const m = await reqP(t.objectStore('members').get(mk) as IDBRequest<ViewMembership | undefined>)
      if (m) { m.rowIds.push(row.id); t.objectStore('members').put(m) }
    }
    const out = t.objectStore('outbox')
    out.delete(op.seq!)
    // ops queued against the temporary id while the create was on the wire
    const rest = await reqP(out.index('table').getAll([acc, op.tableId]) as IDBRequest<Op[]>)
    for (const o of rest) {
      if (o.rowId !== op.rowId || o.seq === op.seq) continue
      o.rowId = row.id
      if (o.kind === 'update') {
        o.baseLastEditAt = row.lastEditAt
        for (const k of Object.keys(o.cells)) o.base[Number(k)] = row.cells[Number(k)] ?? null
      }
      out.put(o)
    }
  })
}

async function finishUpdate(acc: string, op: UpdateOp, r: ApiRow) {
  const fresh = toStoredRow(acc, r)
  await tx(['rows', 'outbox'], 'readwrite', async (t) => {
    const rows = t.objectStore('rows')
    const prev = await reqP(rows.get(fresh.k) as IDBRequest<StoredRow | undefined>)
    if (prev) fresh.cells = { ...prev.cells, ...fresh.cells }
    rows.put(fresh)
    const out = t.objectStore('outbox')
    out.delete(op.seq!)
    // rebase later edits of the same row onto what we just wrote
    const rest = await reqP(out.index('table').getAll([acc, op.tableId]) as IDBRequest<Op[]>)
    for (const o of rest) {
      if (o.kind !== 'update' || o.rowId !== op.rowId || o.seq === op.seq) continue
      o.baseLastEditAt = fresh.lastEditAt
      for (const k of Object.keys(o.cells)) {
        const col = Number(k)
        if (col in op.cells) o.base[col] = fresh.cells[col] ?? op.cells[col]
      }
      out.put(o)
    }
  })
}

async function finishDelete(acc: string, op: Op) {
  await tx(['rows', 'members', 'outbox'], 'readwrite', async (t) => {
    t.objectStore('rows').delete(rowKey(acc, op.tableId, op.rowId))
    t.objectStore('outbox').delete(op.seq!)
    if (op.viewId) {
      const mk = nodeKey(acc, 'view', op.viewId)
      const m = await reqP(t.objectStore('members').get(mk) as IDBRequest<ViewMembership | undefined>)
      if (m) { m.rowIds = m.rowIds.filter((id) => id !== op.rowId); t.objectStore('members').put(m) }
    }
  })
}
