import { describe, expect, it } from 'vitest'
import { csvField, toCsv } from '../src/lib/csv'
import type { Column, StoredRow } from '../src/lib/types'
import { META_COLUMNS } from '../src/lib/values'

const col = (id: number, title: string, type: string, subtype = '', extra: Partial<Column> = {}): Column =>
  ({ ...META_COLUMNS[0], id, tableId: 1, title, type, subtype, ...extra })
const row = (id: number, cells: StoredRow['cells']): StoredRow =>
  ({ k: `a|1|${id}`, acc: 'a', tableId: 1, id, createdBy: 'alice', createdAt: '2026-01-02 03:04:05', lastEditBy: 'bob', lastEditAt: '2026-02-03 04:05:06', cells })

describe('CSV export', () => {
  it('writes values for reuse, quotes what needs it, and guards against formulas', () => {
    const cols = [
      col(1, 'Name, full', 'text', 'line'), col(2, 'Price', 'number', '', { numberPrefix: '$', numberDecimals: 2 }),
      col(3, 'Stage', 'selection', '', { selectionOptions: [{ id: 1, label: 'Open' }, { id: 2, label: 'Done' }] }),
      col(4, 'Tags', 'selection', 'multi', { selectionOptions: [{ id: 1, label: 'a' }, { id: 2, label: 'b' }] }),
      col(5, 'OK', 'selection', 'check'), col(6, 'Notes', 'text', 'rich'), META_COLUMNS[1],
    ]
    const csv = toCsv(cols, [
      row(7, { 1: 'He said "hi"', 2: -5.5, 3: 2, 4: [1, 2], 5: 'true', 6: '**bold**\nline 2' }),
      row(8, { 1: '=HYPERLINK("x")', 2: null, 3: null, 4: [], 6: '' }),
    ])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv.slice(1).split('\r\n')).toEqual([
      '"Name, full",Price,Stage,Tags,OK,Notes,建立者',
      '"He said ""hi""",-5.5,Done,"a, b",true,"**bold**\nline 2",alice',
      `"'=HYPERLINK(""x"")",,,,false,,alice`,
      '',
    ])
  })

  it('leaves negative numbers alone but not text that starts like a formula', () => {
    expect(csvField('-3', true)).toBe('-3')
    expect(csvField('-3')).toBe("'-3")
    expect(csvField('@sum')).toBe("'@sum")
    expect(csvField('plain')).toBe('plain')
  })
})
