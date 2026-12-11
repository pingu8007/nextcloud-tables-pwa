import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { loginWithAppPassword } from '../src/lib/auth'
import { getColumns, getNode, getTableRows, nodeKey } from '../src/lib/db'
import { canManage, createTable, updateTable } from '../src/lib/structure'
import { syncAccount } from '../src/lib/sync'
import type { Account, NodeMeta } from '../src/lib/types'

let srv: { server: import('node:http').Server; state: ReturnType<typeof createState>; url: string }
let acc: Account

beforeAll(async () => {
  srv = await startMockServer({ state: createState() })
  acc = await loginWithAppPassword(srv.url, 'alice', 'app-pass-1')
  await syncAccount(acc.id, { nav: true })
})
afterAll(() => srv.server.close())

describe('tables', () => {
  it('creates an empty table and lists it', async () => {
    const key = await createTable(acc, '  新表格 ', '🧪', 'custom')
    const n = await getNode(key)
    expect(n).toMatchObject({ title: '新表格', emoji: '🧪', type: 'table', archived: false, permissions: null })
    expect((await getColumns(key))!.columns).toEqual([])
  })

  it('creates a table from a template and downloads its columns and rows', async () => {
    const key = await createTable(acc, '待辦清單', '', 'todo')
    const n = (await getNode(key))!
    expect(n.emoji).toBeNull()
    expect((await getColumns(key))!.columns.length).toBe(1)
    expect(await getTableRows(acc.id, n.tableId)).toHaveLength(1)
  })

  it('renames without unarchiving, and archives and restores', async () => {
    const key = nodeKey(acc.id, 'table', 1)
    const before = (await getNode(key))!
    await updateTable(acc, before, { archived: true })
    const archived = (await getNode(key))!
    expect(archived.archived).toBe(true)
    // v1 answers without the row count: the cached count stays
    expect(archived.rowsCount).toBe(before.rowsCount)
    // v1 treats a missing `archived` as false; a rename must keep the table archived
    await updateTable(acc, archived, { title: '改名後' })
    expect(srv.state.tables[0]).toMatchObject({ title: '改名後', archived: true })
    expect((await getNode(key))!).toMatchObject({ title: '改名後', archived: true, offline: before.offline })
    await updateTable(acc, (await getNode(key))!, { archived: false, title: '專案任務' })
    expect(srv.state.tables[0]).toMatchObject({ title: '專案任務', archived: false })
  })

  it('only allows structure changes with the manage permission', async () => {
    const n = (await getNode(nodeKey(acc.id, 'table', 1)))!
    const shared: NodeMeta = { ...n, permissions: { read: true, create: true, update: true, delete: true, manage: false } }
    expect(canManage(n)).toBe(true)
    expect(canManage(shared)).toBe(false)
    expect(canManage({ ...n, type: 'view' })).toBe(false)
    await expect(updateTable(acc, shared, { title: 'x' })).rejects.toThrow('manage')
  })
})
