// Row edits. They are sent to the server immediately and need a connection: there is
// no offline queue. Offline use is for viewing. The cache is updated from the server's
// answer, so it always holds server state.
//
// Only tables are edited. Views are read-only: a row added or changed in a view can fall
// outside the view's filter, and a user without access to the table cannot reach it again.
//
// Only changed cells are sent, and the server merges them into the row: concurrent
// edits of other columns are kept; for the same column the last write wins.
import { HttpError, toStoredRow, type ApiRow } from './api'
import { clientFor } from './auth'
import { emit } from './bus'
import { getNodes, reqP, rowKey, tx } from './db'
import { assertSessionUser, mergeCells } from './sync'
import type { Account, CellValue, Column, NodeMeta, StoredRow, ViewMembership } from './types'
import { toApiValue } from './values'

function apiData(columns: Column[], cells: Record<number, CellValue>) {
  const byId = new Map(columns.map((c) => [c.id, c]))
  const data: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(cells)) {
    const c = byId.get(Number(k))
    data[k] = c ? toApiValue(c, v) : v
  }
  return data
}

/** Store the server's row: cells of `columns` missing from the answer were cleared, others are kept. */
async function storeRow(acc: string, r: ApiRow, columns: Column[]): Promise<StoredRow> {
  const fresh = toStoredRow(acc, r)
  const answered = new Set(columns.map((c) => c.id))
  return tx('rows', 'readwrite', async (t) => {
    const rows = t.objectStore('rows')
    const prev = await reqP(rows.get(fresh.k) as IDBRequest<StoredRow | undefined>)
    if (prev) fresh.cells = mergeCells(prev.cells, fresh.cells, answered)
    rows.put(fresh)
    return fresh
  })
}

async function before(acc: Account, node: NodeMeta) {
  if (node.type !== 'table') throw new Error('views are read-only')
  // Nextcloud app build: never write with another user's session
  if (acc.authType === 'session') await assertSessionUser(acc)
}

/**
 * Tables v1 answers a new row with createdBy/createdAt/lastEditBy/lastEditAt null. Until the
 * next sync brings the server's values, fill in this user and now (UTC, as Tables reports).
 */
function withEditInfo<T extends { createdBy: string | null; createdAt: string | null; lastEditBy: string | null; lastEditAt: string | null }>(acc: Account, r: T, isNew: boolean): T {
  if (r.lastEditAt) return r
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
  return {
    ...r,
    lastEditBy: acc.userId, lastEditAt: now,
    ...(isNew && !r.createdAt ? { createdBy: acc.userId, createdAt: now } : {}),
  }
}

export async function createRow(acc: Account, node: NodeMeta, columns: Column[], cells: Record<number, CellValue>): Promise<StoredRow> {
  await before(acc, node)
  const r = withEditInfo(acc, await clientFor(acc).createRowInTable(node.tableId, apiData(columns, cells)), true)
  const row = await storeRow(acc.id, r, columns)
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
  return row
}

export async function updateRow(acc: Account, node: NodeMeta, columns: Column[], rowId: number, changed: Record<number, CellValue>): Promise<StoredRow> {
  await before(acc, node)
  const r = withEditInfo(acc, await clientFor(acc).updateRow(rowId, apiData(columns, changed)), false)
  const row = await storeRow(acc.id, r, columns)
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
  return row
}

export async function deleteRow(acc: Account, node: NodeMeta, rowId: number): Promise<void> {
  await before(acc, node)
  try {
    await clientFor(acc).deleteRow(rowId)
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e // already gone: fine
  }
  const viewKeys = (await getNodes(acc.id)).filter((n) => n.type === 'view' && n.tableId === node.tableId).map((n) => n.key)
  await tx(['rows', 'members'], 'readwrite', async (t) => {
    t.objectStore('rows').delete(rowKey(acc.id, node.tableId, rowId))
    for (const k of viewKeys) {
      const m = await reqP(t.objectStore('members').get(k) as IDBRequest<ViewMembership | undefined>)
      if (m && m.rowIds.includes(rowId)) { m.rowIds = m.rowIds.filter((id) => id !== rowId); t.objectStore('members').put(m) }
    }
  })
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
}

