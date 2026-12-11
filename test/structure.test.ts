import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { loginWithAppPassword } from '../src/lib/auth'
import { get, getColumns, getNode, getTableRows, nodeKey, rowKey } from '../src/lib/db'
import { canManage, countUses, createColumn, createTable, deleteColumn, fullColumnBody, ocsUsable, savedWidth, setColumnWidth, updateColumn, updateTable, updateTableV2 } from '../src/lib/structure'
import { syncAccount } from '../src/lib/sync'
import type { Account, NodeMeta, StoredRow } from '../src/lib/types'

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

describe('columns', () => {
  const tKey = () => nodeKey(acc.id, 'table', 1)
  const cols = async () => (await getColumns(tKey()))!.columns
  const draft = { title: '', description: '', mandatory: false }

  it('creates a single-choice column with options and a default, in the formats of the web interface', async () => {
    await syncAccount(acc.id, { pull: [tKey(), nodeKey(acc.id, 'view', 5)] })
    const node = (await getNode(tKey()))!
    const c = await createColumn(acc, node, 'selection', {
      ...draft, title: '階段', selectionOptions: [{ id: 1, label: '規劃' }, { id: 2, label: '執行' }], selectionDefault: 2,
    })
    const stored = srv.state.columns.find((x: { id: number }) => x.id === c.id)
    expect(stored).toMatchObject({ type: 'selection', subtype: '', selectionDefault: '2', selectionOptions: [{ id: 1, label: '規劃' }, { id: 2, label: '執行' }] })
    expect((await cols()).map((x) => x.title)).toContain('階段')
  })

  it('creates check, multi, date and link columns with their defaults', async () => {
    const node = (await getNode(tKey()))!
    await createColumn(acc, node, 'selection-check', { ...draft, title: '勾', selectionDefault: true })
    await createColumn(acc, node, 'selection-multi', { ...draft, title: '多', selectionOptions: [{ id: 1, label: 'a' }, { id: 2, label: 'b' }], selectionDefault: [2] })
    await createColumn(acc, node, 'datetime-date', { ...draft, title: '日', datetimeNow: true })
    await createColumn(acc, node, 'text-link', { ...draft, title: '鏈' })
    const by = (t: string) => srv.state.columns.find((x: { title: string }) => x.title === t)
    expect(by('勾')).toMatchObject({ subtype: 'check', selectionDefault: 'true', selectionOptions: null })
    expect(by('多').selectionDefault).toBe('[2]')
    expect(by('日').datetimeDefault).toBe('today')
    expect(by('鏈').textAllowedPattern).toBe('url,files,contacts')
  })

  it('an update keeps fields this app does not edit (width, link providers, technical name)', async () => {
    const node = (await getNode(tKey()))!
    const link = srv.state.columns.find((x: { title: string }) => x.title === '鏈')
    link.customSettings = { width: 240, showPreview: true }
    link.technicalName = 'my_link'
    await updateColumn(acc, node, link.id, { ...draft, title: '連結欄', description: '說明' })
    expect(link).toMatchObject({ title: '連結欄', description: '說明', textAllowedPattern: 'url,files,contacts', technicalName: 'my_link', customSettings: { width: 240, showPreview: true } })
  })

  it('keeps option ids when options are renamed, added and removed', async () => {
    const node = (await getNode(tKey()))!
    const c = srv.state.columns.find((x: { title: string }) => x.title === '階段')
    await updateColumn(acc, node, c.id, { ...draft, title: '階段', selectionOptions: [{ id: 2, label: '進行' }, { id: 3, label: '結束' }], selectionDefault: 3 })
    expect(c.selectionOptions).toEqual([{ id: 2, label: '進行' }, { id: 3, label: '結束' }])
    expect(c.selectionDefault).toBe('3')
  })

  it('counts cached rows that use removed options, and deleting a column drops its cells', async () => {
    const node = (await getNode(tKey()))!
    // column 2 (狀態) holds option ids 1..3 in 1200 rows
    expect(await countUses(acc.id, 1, 2, [1])).toBe(400)
    expect(await countUses(acc.id, 1, 7)).toBe(240) // 備註 is set in every fifth row
    await deleteColumn(acc, node, 7)
    expect((await cols()).some((c) => c.id === 7)).toBe(false)
    const r = await get<StoredRow>('rows', rowKey(acc.id, 1, 5))
    expect(7 in r!.cells).toBe(false)
    expect(srv.state.views[0].columns).not.toContain(7)
  })

  it('maps the answer of a column to a complete update body', () => {
    const body = fullColumnBody({ type: 'usergroup', subtype: '', title: 'u', showUserStatus: true, usergroupDefault: [{ id: 'bob', type: 0 }], customSettings: [] })
    expect(body).toMatchObject({ usergroupShowUserStatus: true, usergroupDefault: '[{"id":"bob","type":0}]', customSettings: {} })
    expect('selectionOptions' in body).toBe(false)
  })
})

describe('widths, description and column order', () => {
  const tKey = () => nodeKey(acc.id, 'table', 1)

  it('saves a width and clears it again, keeping the other settings', async () => {
    const node = (await getNode(tKey()))!
    const c = srv.state.columns.find((x: { id: number }) => x.id === 1)
    c.customSettings = { showPreview: false }
    await setColumnWidth(acc, node, 1, 1234)
    expect(c.customSettings).toEqual({ showPreview: false, width: 1000 }) // clamped to the server's range
    expect(savedWidth((await getColumns(tKey()))!.columns.find((x) => x.id === 1)!)).toBe(1000)
    await updateColumn(acc, node, 1, { title: c.title, description: '', mandatory: true, width: null })
    expect(c.customSettings).toEqual({ showPreview: false, width: null })
    expect(c.mandatory).toBe(true)
  })

  it('reads only valid saved widths', () => {
    expect(savedWidth({ customSettings: { width: 200 } })).toBe(200)
    expect(savedWidth({ customSettings: { width: null } })).toBeNull()
    expect(savedWidth({ customSettings: [] })).toBeNull()
    expect(savedWidth({ customSettings: { width: 20 } })).toBeNull()
  })

  it('changes description and column order through API v2 when OCS is usable', async () => {
    const srv2 = await startMockServer({ state: createState(), cors: true })
    try {
      const acc2 = await loginWithAppPassword(srv2.url, 'alice', 'app-pass-1')
      await syncAccount(acc2.id, { nav: true })
      const a2 = (await get<Account>('accounts', acc2.id))!
      expect(ocsUsable(a2)).toBe(true)
      expect(ocsUsable(acc)).toBe(false)
      const key = nodeKey(acc2.id, 'table', 1)
      await updateTableV2(a2, (await getNode(key))!, { description: '專案說明', columnOrder: [3, 1, 2] })
      expect(srv2.state.tables[0]).toMatchObject({ description: '專案說明', columnOrder: [{ columnId: 3, order: 0 }, { columnId: 1, order: 1 }, { columnId: 2, order: 2 }] })
      expect((await getNode(key))!).toMatchObject({ description: '專案說明', columnOrder: [{ columnId: 3, order: 0 }, { columnId: 1, order: 1 }, { columnId: 2, order: 2 }] })
      expect(srv2.state.tables[0].archived).toBe(false)
    } finally {
      srv2.server.close()
    }
  })
})
