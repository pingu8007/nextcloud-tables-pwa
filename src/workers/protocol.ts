import type { QueryContext } from '../lib/query'
import type { Column, LocalQuery, NodeMeta, ViewRow } from '../lib/types'

export type WorkerRequest =
  // font: the page's font family, for fitting column widths to their content
  | { type: 'open'; reqId: number; key: string; query: LocalQuery; ctx: QueryContext; font: string }
  | { type: 'reload'; reqId: number }
  | { type: 'query'; reqId: number; query: LocalQuery }
  | { type: 'range'; reqId: number; key: string; start: number; end: number }
  | { type: 'close'; reqId: number }

export type WorkerResponse =
  | {
    type: 'result'; reqId: number; key: string; count: number; total: number
    columns: Column[]; allColumns: Column[]; node: NodeMeta
    /** content-fitted width per visible column id, set when the rows are loaded */
    widths: Record<number, number>
  }
  | { type: 'range'; reqId: number; key: string; start: number; rows: ViewRow[] }
  | { type: 'error'; reqId: number; message: string }
