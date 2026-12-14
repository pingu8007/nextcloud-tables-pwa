import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { loginWithAppPassword } from '../src/lib/auth'
import { getNode, nodeKey } from '../src/lib/db'
import { addShare, DEFAULT_PERMISSIONS, listShares, removeShare, setSharePermission } from '../src/lib/shares'
import { columnStats } from '../src/lib/stats'
import { syncAccount } from '../src/lib/sync'
import type { Account, Column, StoredRow } from '../src/lib/types'
import { formatServerTime, META_COLUMNS } from '../src/lib/values'

let srv: { server: import('node:http').Server; state: ReturnType<typeof createState>; url: string }
let acc: Account

beforeAll(async () => {
  srv = await startMockServer({ state: createState() })
  acc = await loginWithAppPassword(srv.url, 'alice', 'app-pass-1')
  await syncAccount(acc.id, { nav: true })
})
afterAll(() => srv.server.close())

describe('shares', () => {
  it('lists, adds, changes and removes shares of a table', async () => {
    const table = (await getNode(nodeKey(acc.id, 'table', 1)))!
    expect((await listShares(acc, table)).map((s) => s.receiver)).toEqual(['bob'])
    const s = await addShare(acc, table, 'staff', 'group', DEFAULT_PERMISSIONS)
    expect(s).toMatchObject({ receiverType: 'group', permissionRead: true, permissionUpdate: false })
    await setSharePermission(acc, s, 'update', true)
    let list = await listShares(acc, table)
    expect(list.map((x) => x.receiver)).toEqual(['bob', 'staff']) // users first
    expect(list.find((x) => x.receiver === 'staff')!.permissionUpdate).toBe(true)
    await removeShare(acc, s)
    list = await listShares(acc, table)
    expect(list.map((x) => x.receiver)).toEqual(['bob'])
  })
})

const col = (id: number, type: string, subtype = '', extra: Partial<Column> = {}): Column => ({ ...META_COLUMNS[0], id, tableId: 1, title: `c${id}`, type, subtype, ...extra })
const rows = (cells: Record<number, unknown>[]) => cells.map((c, i) => ({ id: i + 1, cells: c, createdBy: 'a', createdAt: '', lastEditBy: 'a', lastEditAt: '' }) as unknown as StoredRow)

describe('statistics', () => {
  it('sums numbers, counts options and checks, finds date ranges, counts text', () => {
    const cols = [
      col(1, 'number'), col(2, 'selection', '', { selectionOptions: [{ id: 1, label: '開' }, { id: 2, label: '關' }] }),
      col(3, 'selection', 'check'), col(4, 'datetime', 'date'), col(5, 'text', 'line'),
      col(6, 'selection', 'multi', { selectionOptions: [{ id: 1, label: 'A' }, { id: 2, label: 'B' }] }),
    ]
    const s = columnStats(cols, rows([
      { 1: 2, 2: 1, 3: 'true', 4: '2026-01-05', 5: 'x', 6: [1, 2] },
      { 1: '3.5', 2: 1, 3: 'false', 4: '2025-12-31', 5: 'x', 6: [2] },
      { 1: null, 2: 2, 5: 'y' },
      { 2: null },
    ]))
    expect(s[0]).toEqual({ kind: 'number', columnId: 1, filled: 2, sum: 5.5, min: 2, max: 3.5 })
    expect(s[1]).toEqual({ kind: 'options', columnId: 2, filled: 3, counts: [{ label: '開', n: 2 }, { label: '關', n: 1 }] })
    expect(s[2]).toEqual({ kind: 'check', columnId: 3, checked: 1 })
    expect(s[3]).toEqual({ kind: 'range', columnId: 4, filled: 2, first: '2025-12-31', last: '2026-01-05' })
    expect(s[4]).toEqual({ kind: 'text', columnId: 5, filled: 3, distinct: 2 })
    expect(s[5]).toMatchObject({ kind: 'options', counts: [{ label: 'B', n: 2 }, { label: 'A', n: 1 }] })
  })
})

describe('server times', () => {
  it('reads Tables times as UTC and shows them in local time', () => {
    const local = new Date(Date.UTC(2026, 0, 2, 3, 4))
    const p = (n: number) => String(n).padStart(2, '0')
    expect(formatServerTime('2026-01-02 03:04:05')).toBe(`${local.getFullYear()}-${p(local.getMonth() + 1)}-${p(local.getDate())} ${p(local.getHours())}:${p(local.getMinutes())}`)
    expect(formatServerTime('')).toBe('')
    expect(formatServerTime('not a time')).toBe('not a time')
  })
})
