// Local edits: queued operations with coalescing, and overlaying them on server rows.
import { reqP, tx, getOpsForTable } from './db'
import { emit } from './bus'
import { sameValue } from './values'
import type { CellValue, CreateOp, DeleteOp, Op, StoredRow, UpdateOp, ViewRow } from './types'

async function opsForRow(t: IDBTransaction, acc: string, tableId: number, rowId: number): Promise<Op[]> {
  const all = await reqP(t.objectStore('outbox').index('table').getAll([acc, tableId]) as IDBRequest<Op[]>)
  return all.filter((o) => o.rowId === rowId).sort((a, b) => a.seq! - b.seq!)
}

let tempCounter = 0
/** Negative ids mark rows created offline until the server assigns a real id. */
export function newTempId(): number {
  tempCounter = (tempCounter + 1) % 1000
  return -(Date.now() * 1000 + tempCounter)
}

export async function enqueueCreate(acc: string, tableId: number, viewId: number | undefined, cells: Record<number, CellValue>): Promise<number> {
  const rowId = newTempId()
  const op: CreateOp = { kind: 'create', acc, tableId, viewId, rowId, cells, status: 'pending', createdAt: Date.now() }
  await tx('outbox', 'readwrite', (t) => reqP(t.objectStore('outbox').add(op)))
  emit({ type: 'outbox', acc })
  emit({ type: 'rows', acc, tableId })
  return rowId
}

/**
 * Queue changed cells of a row. `server` is the current server state of the row
 * (null for rows created offline).
 */
export async function enqueueUpdate(
  acc: string, tableId: number, viewId: number | undefined, rowId: number,
  changed: Record<number, CellValue>, server: StoredRow | null,
): Promise<void> {
  await tx('outbox', 'readwrite', async (t) => {
    const store = t.objectStore('outbox')
    const ops = await opsForRow(t, acc, tableId, rowId)
    if (ops.some((o) => o.kind === 'delete')) return

    const create = ops.find((o) => o.kind === 'create') as CreateOp | undefined
    if (create && create.status !== 'inflight') {
      Object.assign(create.cells, changed)
      store.put(create)
      return
    }

    const upd = ops.find((o) => o.kind === 'update' && o.status !== 'inflight') as UpdateOp | undefined
    if (upd) {
      for (const [k, v] of Object.entries(changed)) {
        const col = Number(k)
        if (!(col in upd.base)) upd.base[col] = server ? server.cells[col] ?? null : null
        upd.cells[col] = v
      }
      // drop cells that went back to their base value
      for (const k of Object.keys(upd.cells)) {
        const col = Number(k)
        if (sameValue(upd.cells[col], upd.base[col])) { delete upd.cells[col]; delete upd.base[col] }
      }
      if (Object.keys(upd.cells).length === 0 && upd.status !== 'conflict') store.delete(upd.seq!)
      else {
        if (upd.status === 'failed') { upd.status = 'pending'; delete upd.error }
        store.put(upd)
      }
      return
    }

    const base: Record<number, CellValue> = {}
    const cells: Record<number, CellValue> = {}
    for (const [k, v] of Object.entries(changed)) {
      const col = Number(k)
      const b = server ? server.cells[col] ?? null : null
      if (server && sameValue(v, b)) continue
      base[col] = b
      cells[col] = v
    }
    if (Object.keys(cells).length === 0) return
    const op: UpdateOp = {
      kind: 'update', acc, tableId, viewId, rowId, cells, base,
      baseLastEditAt: server?.lastEditAt ?? '', status: 'pending', createdAt: Date.now(),
    }
    store.add(op)
  })
  emit({ type: 'outbox', acc })
  emit({ type: 'rows', acc, tableId })
}

export async function enqueueDelete(acc: string, tableId: number, viewId: number | undefined, rowId: number): Promise<void> {
  await tx('outbox', 'readwrite', async (t) => {
    const store = t.objectStore('outbox')
    const ops = await opsForRow(t, acc, tableId, rowId)
    let inflight = false
    for (const o of ops) {
      if (o.status === 'inflight') inflight = true
      else store.delete(o.seq!)
    }
    // a never-synced row simply disappears, unless its create is on the wire right now
    if (rowId < 0 && !inflight) return
    const op: DeleteOp = { kind: 'delete', acc, tableId, viewId, rowId, status: 'pending', createdAt: Date.now() }
    store.add(op)
  })
  emit({ type: 'outbox', acc })
  emit({ type: 'rows', acc, tableId })
}

export async function discardOp(seq: number, acc: string, tableId: number) {
  await tx('outbox', 'readwrite', (t) => reqP(t.objectStore('outbox').delete(seq)))
  emit({ type: 'outbox', acc })
  emit({ type: 'rows', acc, tableId })
}

/** Resolve an update conflict: keep local values (force push) or accept the server's. */
export async function resolveConflict(op: UpdateOp, choice: 'mine' | 'server') {
  if (choice === 'server') return discardOp(op.seq!, op.acc, op.tableId)
  await tx('outbox', 'readwrite', (t) => {
    op.status = 'pending'
    op.baseLastEditAt = '*' // skip the conflict check on the next push
    delete op.server
    delete op.error
    return reqP(t.objectStore('outbox').put(op))
  })
  emit({ type: 'outbox', acc: op.acc })
  emit({ type: 'rows', acc: op.acc, tableId: op.tableId })
}

export async function retryOp(op: Op) {
  await tx('outbox', 'readwrite', (t) => {
    op.status = 'pending'
    delete op.error
    return reqP(t.objectStore('outbox').put(op))
  })
  emit({ type: 'outbox', acc: op.acc })
}

/**
 * Overlay queued ops on server rows. Returns rows in insertion order of `rows`,
 * followed by rows created offline. Deleted rows are omitted.
 */
export function overlay(rows: StoredRow[], ops: Op[], userId: string): ViewRow[] {
  if (ops.length === 0) return rows
  const byRow = new Map<number, Op[]>()
  for (const o of ops.slice().sort((a, b) => a.seq! - b.seq!)) {
    const l = byRow.get(o.rowId)
    if (l) l.push(o); else byRow.set(o.rowId, [o])
  }
  const out: ViewRow[] = []
  const apply = (base: ViewRow, list: Op[]): ViewRow | null => {
    let r: ViewRow = base
    for (const o of list) {
      if (o.kind === 'delete') return null
      if (o.kind === 'update') {
        r = { ...r, cells: { ...r.cells, ...o.cells }, pending: o.status === 'conflict' ? 'conflict' : o.status === 'failed' ? 'failed' : r.pending ?? 'update' }
      }
    }
    return r
  }
  for (const row of rows) {
    const list = byRow.get(row.id)
    if (!list) { out.push(row); continue }
    byRow.delete(row.id)
    const r = apply(row, list)
    if (r) out.push(r)
  }
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  for (const [rowId, list] of byRow) {
    const create = list.find((o) => o.kind === 'create') as CreateOp | undefined
    if (!create) continue // update for a row we don't hold (e.g. outside this view)
    const r = apply({
      k: `${create.acc}|${create.tableId}|${rowId}`, acc: create.acc, tableId: create.tableId, id: rowId,
      createdBy: userId, createdAt: now, lastEditBy: userId, lastEditAt: now,
      cells: { ...create.cells }, pending: create.status === 'failed' ? 'failed' : 'create',
    }, list.filter((o) => o !== create))
    if (r) out.push(r)
  }
  return out
}

export const pendingOpsForTable = getOpsForTable
