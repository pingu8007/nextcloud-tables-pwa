// Holds the rows of the open node, applies local filter/sort off the main thread and
// hands out windows of rows for the virtual list. Only one node is kept in memory.
import { getColumns, getMembership, getNode, getOpsForTable, getTableRows, nodeKey, reqP, rowKey, tx } from '../lib/db'
import { overlay } from '../lib/outbox'
import { columnMap, matchFilter, matchSearch, sorter, type QueryContext } from '../lib/query'
import type { Column, LocalQuery, NodeMeta, Op, StoredRow, ViewRow } from '../lib/types'
import type { WorkerRequest, WorkerResponse } from './protocol'

interface State {
  node: NodeMeta
  columns: Column[] // visible, ordered
  allColumns: Column[] // for value conversion in filters (incl. hidden table columns)
  rows: ViewRow[]
  ops: Op[]
  order: Int32Array // indexes into rows after filter/sort
  query: LocalQuery
  ctx: QueryContext
}

let state: State | null = null
const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m)

function orderColumns(node: NodeMeta, cols: Column[]): Column[] {
  const order = new Map<number, number>()
  if (node.type === 'view') node.columnSettings?.forEach((s) => order.set(s.columnId, s.order))
  else node.columnOrder?.forEach((s) => order.set(s.columnId, s.order))
  const idx = new Map(cols.map((c, i) => [c.id, i]))
  return cols.slice().sort((a, b) =>
    (order.get(a.id) ?? 1e6 + idx.get(a.id)!) - (order.get(b.id) ?? 1e6 + idx.get(b.id)!))
}

async function load(key: string, query: LocalQuery, ctx: QueryContext): Promise<State | null> {
  const node = await getNode(key)
  if (!node) return null
  const nc = await getColumns(key)
  let tableCols = nc?.columns ?? []
  if (node.type === 'view') {
    const t = await getColumns(nodeKey(node.acc, 'table', node.tableId))
    if (t) tableCols = [...tableCols, ...t.columns.filter((c) => !tableCols.some((x) => x.id === c.id))]
  }
  const columns = orderColumns(node, nc?.columns ?? [])

  let server: StoredRow[]
  if (node.type === 'table') {
    server = await getTableRows(node.acc, node.tableId)
  } else {
    const m = await getMembership(key)
    const ids = m?.rowIds ?? []
    server = await tx('rows', 'readonly', async (t) => {
      const store = t.objectStore('rows')
      const reqs = ids.map((id) => reqP(store.get(rowKey(node.acc, node.tableId, id)) as IDBRequest<StoredRow | undefined>))
      return (await Promise.all(reqs)).filter((r): r is StoredRow => !!r)
    })
  }
  let ops = await getOpsForTable(node.acc, node.tableId)
  // rows created in another view of the same table don't belong here
  if (node.type === 'view') ops = ops.filter((o) => o.kind !== 'create' || o.viewId === node.id)
  const rows = overlay(server, ops, ctx.userId)
  return { node, columns, allColumns: tableCols, rows, ops, order: new Int32Array(0), query, ctx }
}

function compute(s: State) {
  const cols = columnMap(s.allColumns.length ? s.allColumns : s.columns)
  const q = s.query
  const sortRules = q.sort.length ? q.sort : (q.useViewDefaults ? s.node.sort ?? [] : [])
  const idx: number[] = []
  const search = q.search.trim()
  for (let i = 0; i < s.rows.length; i++) {
    const r = s.rows[i]
    if (!matchFilter(r, q.filter, cols, s.ctx)) continue
    if (search && !matchSearch(r, search, s.columns)) continue
    idx.push(i)
  }
  // always sort: IndexedDB returns rows in string-key order (1, 10, 100, …); falls back to id order
  const cmp = sorter(sortRules, cols)
  idx.sort((a, b) => cmp(s.rows[a], s.rows[b]))
  s.order = Int32Array.from(idx)
}

function summary(s: State, reqId: number): WorkerResponse {
  const pending = s.ops.length
  const conflicts = s.ops.filter((o) => o.status === 'conflict' || o.status === 'failed').length
  return {
    type: 'result', reqId, key: s.node.key, count: s.order.length, total: s.rows.length,
    columns: s.columns, allColumns: s.allColumns, node: s.node, pending, conflicts,
  }
}

self.addEventListener('message', async (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data
  try {
    switch (m.type) {
      case 'open':
      case 'reload': {
        const key = m.type === 'open' ? m.key : state?.node.key
        if (!key) return
        const q = m.type === 'open' ? m.query : state!.query
        const ctx = m.type === 'open' ? m.ctx : state!.ctx
        const s = await load(key, q, ctx)
        if (!s) { state = null; post({ type: 'error', reqId: m.reqId, message: 'not found' }); return }
        compute(s)
        state = s
        post(summary(s, m.reqId))
        break
      }
      case 'query': {
        if (!state) return
        state.query = m.query
        compute(state)
        post(summary(state, m.reqId))
        break
      }
      case 'range': {
        if (!state || state.node.key !== m.key) return
        const end = Math.min(m.end, state.order.length)
        const rows: ViewRow[] = []
        for (let i = Math.max(0, m.start); i < end; i++) rows.push(state.rows[state.order[i]])
        post({ type: 'range', reqId: m.reqId, key: m.key, start: m.start, rows })
        break
      }
      case 'close':
        state = null
        break
    }
  } catch (e) {
    post({ type: 'error', reqId: m.reqId, message: (e as Error).message })
  }
})
