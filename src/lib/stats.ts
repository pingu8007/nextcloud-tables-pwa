// Per-column statistics of the rows shown (after filter and search), computed in the
// query worker. Works offline: only cached rows are used.
import type { Column, StoredRow } from './types'
import { cellOf, checkValue, display, isEmpty, kindOf, optionLabel } from './values'

export type ColumnStats =
  | { kind: 'number'; columnId: number; filled: number; sum: number; min: number; max: number }
  | { kind: 'options'; columnId: number; filled: number; counts: { label: string; n: number }[] }
  | { kind: 'check'; columnId: number; checked: number }
  | { kind: 'range'; columnId: number; filled: number; first: string; last: string }
  | { kind: 'text'; columnId: number; filled: number; distinct: number }

export function columnStats(columns: Column[], rows: StoredRow[]): ColumnStats[] {
  return columns.map((c): ColumnStats => {
    const k = kindOf(c)
    const values = rows.map((r) => cellOf(r, c.id))
    const filled = values.filter((v) => !isEmpty(v))
    if (k === 'number' || k === 'number-stars' || k === 'number-progress') {
      const nums = filled.map(Number).filter((n) => Number.isFinite(n))
      let sum = 0, min = Infinity, max = -Infinity
      for (const n of nums) { sum += n; if (n < min) min = n; if (n > max) max = n }
      return { kind: 'number', columnId: c.id, filled: nums.length, sum, min: nums.length ? min : 0, max: nums.length ? max : 0 }
    }
    if (k === 'selection-check') return { kind: 'check', columnId: c.id, checked: values.filter(checkValue).length }
    if (k === 'selection' || k === 'selection-multi') {
      const counts = new Map<string, number>()
      for (const v of filled) {
        for (const id of Array.isArray(v) ? v : [v]) {
          const label = optionLabel(c, id) || String(id)
          counts.set(label, (counts.get(label) ?? 0) + 1)
        }
      }
      return {
        kind: 'options', columnId: c.id, filled: filled.length,
        counts: [...counts].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)),
      }
    }
    if (k === 'datetime' || k === 'datetime-date' || k === 'datetime-time') {
      // stored as sortable strings (Y-m-d H:i, Y-m-d, H:i)
      const s = filled.map(String).sort()
      return { kind: 'range', columnId: c.id, filled: s.length, first: s[0] ?? '', last: s[s.length - 1] ?? '' }
    }
    return { kind: 'text', columnId: c.id, filled: filled.length, distinct: new Set(filled.map((v) => display(c, v))).size }
  })
}
