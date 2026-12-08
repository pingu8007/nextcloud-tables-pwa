import { describe, expect, it } from 'vitest'
import { columnMap, matchFilter, matchRule, resolveMagic, sorter } from '../src/lib/query'
import type { Column, StoredRow } from '../src/lib/types'

const col = (id: number, type: string, subtype = '', extra: Partial<Column> = {}): Column => ({
  id, tableId: 1, title: `c${id}`, description: null, type, subtype, mandatory: false,
  numberDefault: null, numberMin: null, numberMax: null, numberDecimals: null, numberPrefix: '', numberSuffix: '',
  textDefault: null, textAllowedPattern: null, textMaxLength: null, selectionOptions: null, selectionDefault: null,
  datetimeDefault: null, usergroupMultipleItems: null, ...extra,
})
const opts = [{ id: 1, label: 'Red' }, { id: 2, label: 'Green' }, { id: 3, label: 'Blue' }]
const cols = [
  col(10, 'text', 'line'), col(11, 'number'), col(12, 'selection', '', { selectionOptions: opts }),
  col(13, 'selection', 'multi', { selectionOptions: opts }), col(14, 'selection', 'check'),
  col(15, 'datetime', 'date'), col(16, 'datetime', ''), col(17, 'usergroup'),
]
const row = (id: number, cells: Record<number, unknown>): StoredRow => ({
  k: `a|1|${id}`, acc: 'a', tableId: 1, id, createdBy: 'alice', createdAt: '2024-01-01 10:00:00',
  lastEditBy: 'bob', lastEditAt: '2024-02-01 10:00:00', cells,
})
const ctx = { userId: 'alice', displayName: 'Alice', now: new Date(2024, 5, 15, 12, 30) }
const cm = columnMap(cols)

describe('magic values', () => {
  it('resolves dates and users', () => {
    expect(resolveMagic('@datetime-date-today', ctx)).toBe('2024-06-15')
    expect(resolveMagic('@datetime-date-start-of-month', ctx)).toBe('2024-06-01')
    expect(resolveMagic('@datetime-date-start-of-week', ctx)).toBe('2024-06-09') // Sunday
    expect(resolveMagic('@datetime-days-ago:5', ctx)).toBe('2024-06-10')
    expect(resolveMagic('@me', ctx)).toBe('alice')
    expect(resolveMagic('@my-name', ctx)).toBe('Alice')
    expect(resolveMagic('plain', ctx)).toBe('plain')
  })
})

describe('matchRule', () => {
  const r = row(1, { 10: 'Hello World', 11: 42, 12: 2, 13: [1, 3], 14: 'true', 15: '2024-06-10', 16: '2024-06-15 08:00', 17: [{ id: 'alice', type: 0, displayName: 'Alice' }] })
  const m = (c: number, operator: string, value: unknown) => matchRule(cm.get(c)!, r.cells[c], { columnId: c, operator, value: value as string }, ctx)
  it('text', () => {
    expect(m(10, 'contains', 'world')).toBe(true)
    expect(m(10, 'begins-with', 'hello')).toBe(true)
    expect(m(10, 'ends-with', 'hello')).toBe(false)
    expect(m(10, 'is-equal', 'hello world')).toBe(true)
    expect(m(10, 'does-not-contain', 'xyz')).toBe(true)
  })
  it('number', () => {
    expect(m(11, 'is-greater-than', '41')).toBe(true)
    expect(m(11, 'is-lower-than-or-equal', '42')).toBe(true)
    expect(m(11, 'is-equal', '43')).toBe(false)
  })
  it('selection', () => {
    expect(m(12, 'is-equal', 'green')).toBe(true)
    expect(m(12, 'is-equal', '@selection-id-2')).toBe(true)
    expect(m(12, 'is-not-equal', '@selection-id-1')).toBe(true)
    expect(matchRule(cm.get(12)!, 2, { columnId: 12, operator: 'contains-item', value: [{ id: 2, label: 'Green' }] }, ctx)).toBe(true)
  })
  it('multi', () => {
    expect(m(13, 'contains', 'blue')).toBe(true)
    expect(matchRule(cm.get(13)!, [1, 3], { columnId: 13, operator: 'contains-item', value: [{ id: 2, label: 'Green' }] }, ctx)).toBe(false)
    expect(matchRule(cm.get(13)!, [1, 3], { columnId: 13, operator: 'contains-item', value: [{ id: 3, label: 'Blue' }] }, ctx)).toBe(true)
  })
  it('check', () => {
    expect(m(14, 'is-equal', '@checked')).toBe(true)
    expect(m(14, 'is-equal', '@unchecked')).toBe(false)
  })
  it('dates', () => {
    expect(m(15, 'is-lower-than', '@datetime-date-today')).toBe(true)
    expect(m(15, 'is-greater-than-or-equal', '@datetime-date-start-of-month')).toBe(true)
    expect(m(16, 'is-greater-than', '@datetime-date-today')).toBe(true) // 08:00 > 00:00
    expect(m(16, 'is-lower-than', '@datetime-now')).toBe(true)
  })
  it('usergroup @me and empty', () => {
    expect(m(17, 'is-equal', '@me')).toBe(true)
    expect(matchRule(cm.get(10)!, '', { columnId: 10, operator: 'is-empty', value: '' }, ctx)).toBe(true)
    expect(matchRule(cm.get(10)!, '', { columnId: 10, operator: 'contains', value: 'a' }, ctx)).toBe(false)
  })
  it('meta columns', () => {
    expect(matchRule(cm.get(-2)!, 'alice', { columnId: -2, operator: 'is-equal', value: '@me' }, ctx)).toBe(true)
  })
})

describe('matchFilter / sorter', () => {
  const rows = [row(1, { 10: 'b', 11: 3 }), row(2, { 10: 'a', 11: 10 }), row(3, { 10: 'c', 11: null }), row(-5, { 10: 'a', 11: 1 })]
  it('OR of AND groups', () => {
    const f = [[{ columnId: 11, operator: 'is-greater-than', value: '2' }, { columnId: 10, operator: 'is-equal', value: 'b' }], [{ columnId: 10, operator: 'is-equal', value: 'c' }]]
    expect(rows.filter((r) => matchFilter(r, f, cm, ctx)).map((r) => r.id)).toEqual([1, 3])
    expect(rows.filter((r) => matchFilter(r, [], cm, ctx))).toHaveLength(4)
  })
  it('multi-key sort with numeric order, empties first, temp rows last on ties', () => {
    const s = rows.slice().sort(sorter([{ columnId: 10, mode: 'ASC' }, { columnId: 11, mode: 'DESC' }], cm))
    expect(s.map((r) => r.id)).toEqual([2, -5, 1, 3])
    const n = rows.slice().sort(sorter([{ columnId: 11, mode: 'ASC' }], cm))
    expect(n.map((r) => r.id)).toEqual([3, -5, 1, 2])
  })
})
