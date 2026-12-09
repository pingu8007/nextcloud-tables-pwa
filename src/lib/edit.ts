// Row edits. They are sent to the server immediately and need a connection: there is
// no offline queue. Offline use is for viewing. The cache is updated from the server's
// answer, so it always holds server state.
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

const viewIdOf = (node: NodeMeta) => (node.type === 'view' ? node.id : undefined)

/**
 * Store the server's row. A view's answer may carry only the view's columns: cells of
 * other columns are kept, cells of `columns` missing from the answer were cleared.
 */
async function storeRow(acc: string, r: ApiRow, columns: Column[], addToView?: string): Promise<StoredRow> {
  const fresh = toStoredRow(acc, r)
  const answered = new Set(columns.map((c) => c.id))
  return tx(['rows', 'members'], 'readwrite', async (t) => {
    const rows = t.objectStore('rows')
    const prev = await reqP(rows.get(fresh.k) as IDBRequest<StoredRow | undefined>)
    if (prev) fresh.cells = mergeCells(prev.cells, fresh.cells, answered)
    rows.put(fresh)
    if (addToView) {
      const m = await reqP(t.objectStore('members').get(addToView) as IDBRequest<ViewMembership | undefined>)
      if (m && !m.rowIds.includes(fresh.id)) { m.rowIds.push(fresh.id); t.objectStore('members').put(m) }
    }
    return fresh
  })
}

async function before(acc: Account) {
  // Nextcloud app build: never write with another user's session
  if (acc.authType === 'session') await assertSessionUser(acc)
}

export async function createRow(acc: Account, node: NodeMeta, columns: Column[], cells: Record<number, CellValue>): Promise<StoredRow> {
  await before(acc)
  const api = clientFor(acc)
  const data = apiData(columns, cells)
  const r = node.type === 'view' ? await api.createRowInView(node.id, data) : await api.createRowInTable(node.tableId, data)
  const row = await storeRow(acc.id, r, columns, node.type === 'view' ? node.key : undefined)
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
  return row
}

export async function updateRow(acc: Account, node: NodeMeta, columns: Column[], rowId: number, changed: Record<number, CellValue>): Promise<StoredRow> {
  await before(acc)
  const r = await clientFor(acc).updateRow(rowId, apiData(columns, changed), viewIdOf(node))
  const row = await storeRow(acc.id, r, columns)
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
  return row
}

export async function deleteRow(acc: Account, node: NodeMeta, rowId: number): Promise<void> {
  await before(acc)
  try {
    await clientFor(acc).deleteRow(rowId, viewIdOf(node))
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

