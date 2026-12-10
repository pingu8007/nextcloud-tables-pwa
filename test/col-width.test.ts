import { describe, expect, it } from 'vitest'
import { estimateWidth, fitColumnWidths, type Measure } from '../src/lib/col-width'
import type { CellValue, Column, StoredRow } from '../src/lib/types'
import { META_COLUMNS } from '../src/lib/values'

const col = (id: number, title: string, type = 'text', subtype = 'line', extra: Partial<Column> = {}): Column =>
  ({ ...META_COLUMNS[0], id, tableId: 1, title, type, subtype, ...extra })
const rows = (values: Record<number, CellValue>[]): StoredRow[] =>
  values.map((cells, i) => ({ k: `a|1|${i}`, acc: 'a', tableId: 1, id: i + 1, cells } as unknown as StoredRow))
// 10px per character, whatever the font
const tenPx: Measure = (text) => [...text].length * 10

describe('column widths fitted to content', () => {
  it('fits short and long text, within the limits', () => {
    const short = col(1, 'ID'), long = col(2, 'Name')
    const w = fitColumnWidths([short, long], rows([{ 1: 'a', 2: 'x'.repeat(20) }, { 1: 'b', 2: 'x'.repeat(25) }]), 'sans', tenPx)
    expect(w[1]).toBe(64) // never narrower than the minimum
    expect(w[2]).toBe(250 + 23) // longest value + padding
    const huge = fitColumnWidths([long], rows([{ 2: 'x'.repeat(100) }]), 'sans', tenPx)
    expect(huge[2]).toBe(320) // capped
  })

  it('ignores a few outliers far above the 95th percentile, but not values just above it', () => {
    const c = col(1, 'T')
    const values = Array.from({ length: 99 }, () => ({ 1: 'x'.repeat(10) }))
    expect(fitColumnWidths([c], rows([...values, { 1: 'x'.repeat(30) }]), 'sans', tenPx)[1]).toBe(100 + 23)
    expect(fitColumnWidths([c], rows([...values, { 1: 'x'.repeat(12) }]), 'sans', tenPx)[1]).toBe(120 + 23)
  })

  it('is at least as wide as the header (with room for the sort arrow)', () => {
    const c = col(1, 'A long column title')
    expect(fitColumnWidths([c], rows([{ 1: 'a' }]), 'sans', tenPx)[1]).toBe(190 + 20 + 23)
  })

  it('counts chips for selections and keeps progress bars at a fixed width', () => {
    const sel = col(1, 'S', 'selection', '', { selectionOptions: [{ id: 1, label: 'Open' }, { id: 2, label: 'Closed' }] as never })
    const prog = col(2, 'P', 'number', 'progress')
    const w = fitColumnWidths([sel, prog], rows([{ 1: 1, 2: 50 }, { 1: 2, 2: 80 }]), 'sans', tenPx)
    expect(w[1]).toBe(60 + 20 + 23) // 'Closed' + chip padding + cell padding
    expect(w[2]).toBe(110)
  })

  it('estimates CJK as wider than Latin text without a canvas', () => {
    expect(estimateWidth('表格', '400 15px x')).toBe(30)
    expect(estimateWidth('ab', '400 15px x')).toBeCloseTo(16.5)
  })
})
