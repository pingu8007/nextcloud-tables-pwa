// Holds the rows of the open node, applies local filter/sort off the main thread and
// hands out windows of rows for the virtual list. Only one node is kept in memory.
// Every request gets exactly one reply, so no caller waits forever.
import { getColumns, getMembership, getNode, getTableRows, nodeKey, reqP, rowKey, tx } from '../lib/db'
import { canvasMeasure, fitColumnWidths } from '../lib/col-width'
import { toCsv } from '../lib/csv'
import { columnMap, matchFilter, matchSearch, sorter, type QueryContext } from '../lib/query'
import type { Column, LocalQuery, NodeMeta, StoredRow, ViewRow } from '../lib/types'
import type { WorkerRequest, WorkerResponse } from './protocol'

interface State {
  node: NodeMeta
  columns: Column[] // visible, ordered
  allColumns: Column[] // for value conversion in filters (incl. hidden table columns)
  rows: ViewRow[]
  order: Int32Array // indexes into rows after filter/sort
  query: LocalQuery
  ctx: QueryContext
  widths: Record<number, number>
}

let state: State | null = null
/** What the UI currently wants; loads started for anything older are discarded. */
let wanted: { key: string; query: LocalQuery; ctx: QueryContext; font: string } | null = null
let measure: ReturnType<typeof canvasMeasure> | null = null
let generation = 0
const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m)

function orderColumns(node: NodeMeta, cols: Column[]): Column[] {
  const order = new Map<number, number>()
  if (node.type === 'view') node.columnSettings?.forEach((s) => order.set(s.columnId, s.order))
  else node.columnOrder?.forEach((s) => order.set(s.columnId, s.order))
  const idx = new Map(cols.map((c, i) => [c.id, i]))
  return cols.slice().sort((a, b) =>
    (order.get(a.id) ?? 1e6 + idx.get(a.id)!) - (order.get(b.id) ?? 1e6 + idx.get(b.id)!))
}

async function load(key: string, query: LocalQuery, ctx: QueryContext, font: string): Promise<State | null> {
  const node = await getNode(key)
  if (!node) return null
  const nc = await getColumns(key)
  let tableCols = nc?.columns ?? []
  if (node.type === 'view') {
    const t = await getColumns(nodeKey(node.acc, 'table', node.tableId))
    if (t) tableCols = [...tableCols, ...t.columns.filter((c) => !tableCols.some((x) => x.id === c.id))]
  }
  const columns = orderColumns(node, nc?.columns ?? [])

  let rows: StoredRow[]
  if (node.type === 'table') {
    rows = await getTableRows(node.acc, node.tableId)
  } else {
    const m = await getMembership(key)
    const ids = m?.rowIds ?? []
    rows = await tx('rows', 'readonly', async (t) => {
      const store = t.objectStore('rows')
      const reqs = ids.map((id) => reqP(store.get(rowKey(node.acc, node.tableId, id)) as IDBRequest<StoredRow | undefined>))
      return (await Promise.all(reqs)).filter((r): r is StoredRow => !!r)
    })
  }
  // widths follow the data, not the filter: they stay put while searching and filtering
  measure ??= canvasMeasure()
  const widths = fitColumnWidths(columns, rows, font, measure, columns[0]?.id)
  return { node, columns, allColumns: tableCols, rows, order: new Int32Array(0), query, ctx, widths }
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
  return {
    type: 'result', reqId, key: s.node.key, count: s.order.length, total: s.rows.length,
    columns: s.columns, allColumns: s.allColumns, node: s.node, widths: s.widths,
  }
}

self.addEventListener('message', async (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data
  const fail = (message: string) => post({ type: 'error', reqId: m.reqId, message })
  try {
    switch (m.type) {
      case 'open':
      case 'reload': {
        if (m.type === 'open') wanted = { key: m.key, query: m.query, ctx: m.ctx, font: m.font }
        if (!wanted) return fail('nothing open')
        const my = ++generation
        const { key, query, ctx, font } = wanted
        const s = await load(key, query, ctx, font)
        // a later open/reload/close started while we were loading: its answer counts
        if (my !== generation) return fail('superseded')
        if (!s) { state = null; return fail('not found') }
        // a search/filter sent while loading changed wanted.query: use the latest one
        s.query = wanted!.query
        compute(s)
        state = s
        post(summary(s, m.reqId))
        break
      }
      case 'query': {
        if (wanted) wanted.query = m.query
        if (!state || state.node.key !== wanted?.key) return fail('not ready')
        state.query = m.query
        compute(state)
        post(summary(state, m.reqId))
        break
      }
      case 'range': {
        if (!state || state.node.key !== m.key) return fail('not ready')
        const end = Math.min(m.end, state.order.length)
        const rows: ViewRow[] = []
        for (let i = Math.max(0, m.start); i < end; i++) rows.push(state.rows[state.order[i]])
        post({ type: 'range', reqId: m.reqId, key: m.key, start: m.start, rows })
        break
      }
      case 'export': {
        if (!state || state.node.key !== m.key) return fail('not ready')
        const s = state
        const rows = m.all ? s.rows : Array.from(s.order, (i) => s.rows[i])
        post({ type: 'export', reqId: m.reqId, csv: toCsv(s.columns, rows), count: rows.length })
        break
      }
      case 'close':
        state = null
        wanted = null
        generation++
        fail('closed')
        break
    }
  } catch (e) {
    fail((e as Error).message)
  }
})
