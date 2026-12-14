import type { QueryContext } from '../lib/query'
import type { ColumnStats } from '../lib/stats'
import type { Column, LocalQuery, NodeMeta, ViewRow } from '../lib/types'

export type WorkerRequest =
  // font: the page's font family, for fitting column widths to their content
  // textScale: page text width / canvas width (see ui/text-scale.ts)
  | { type: 'open'; reqId: number; key: string; query: LocalQuery; ctx: QueryContext; font: string; textScale: number }
  | { type: 'reload'; reqId: number }
  | { type: 'query'; reqId: number; query: LocalQuery }
  | { type: 'range'; reqId: number; key: string; start: number; end: number }
  // CSV of the rows shown now (after filter, sort, search), or of all cached rows
  | { type: 'export'; reqId: number; key: string; all: boolean }
  // statistics of the rows shown now, for these columns
  | { type: 'stats'; reqId: number; key: string; columnIds: number[] }
  // card layout: per row shown now (in order), how many of these columns have a value
  | { type: 'cardFields'; reqId: number; key: string; columnIds: number[] }
  | { type: 'close'; reqId: number }

export type WorkerResponse =
  | {
    type: 'result'; reqId: number; key: string; count: number; total: number
    columns: Column[]; allColumns: Column[]; node: NodeMeta
    /** content-fitted width per visible column id, set when the rows are loaded */
    widths: Record<number, number>
    /** the most recently changed cached row of this table or view */
    lastEdit: { by: string; at: string } | null
  }
  | { type: 'range'; reqId: number; key: string; start: number; rows: ViewRow[] }
  | { type: 'export'; reqId: number; csv: string; count: number }
  | { type: 'stats'; reqId: number; stats: ColumnStats[]; count: number }
  | { type: 'cardFields'; reqId: number; key: string; counts: Uint8Array }
  | { type: 'error'; reqId: number; message: string }
