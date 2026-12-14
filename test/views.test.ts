import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { loginWithAppPassword } from '../src/lib/auth'
import { getMembership, getMeta, getNode, getNodes, getTableRows, nodeKey, setMeta } from '../src/lib/db'
import { canManageView, createView, deleteView, updateView, type ViewDraft } from '../src/lib/structure'
import { syncAccount } from '../src/lib/sync'
import type { Account, NodeMeta } from '../src/lib/types'

let srv: { server: import('node:http').Server; state: ReturnType<typeof createState>; url: string }
let acc: Account

beforeAll(async () => {
  srv = await startMockServer({ state: createState() })
  acc = await loginWithAppPassword(srv.url, 'alice', 'app-pass-1')
  await syncAccount(acc.id, { nav: true, pull: [nodeKey(acc.id, 'table', 1)] })
})
afterAll(() => srv.server.close())

const draft = (patch: Partial<ViewDraft> = {}): ViewDraft => ({
  title: '待辦中', emoji: '📌', description: '',
  columns: [{ columnId: 1, readonly: false, mandatory: false }, { columnId: 2, readonly: true, mandatory: true }],
  filter: [[{ columnId: 2, operator: 'is-equal', value: '@selection-id-1' }]], sort: [{ columnId: 3, mode: 'DESC' }],
  ...patch,
})

describe('views', () => {
  let key = ''
  it('creates a view with its settings in one go, and downloads it', async () => {
    const table = (await getNode(nodeKey(acc.id, 'table', 1)))!
    key = await createView(acc, table, draft())
    const v = srv.state.views.find((x: { title: string }) => x.title === '待辦中')
    expect(v).toMatchObject({
      emoji: '📌', columns: [1, 2], filter: [[{ columnId: 2, operator: 'is-equal', value: '@selection-id-1' }]], sort: [{ columnId: 3, mode: 'DESC' }],
      columnSettings: [{ columnId: 1, order: 0, readonly: false, mandatory: false }, { columnId: 2, order: 1, readonly: true, mandatory: true }],
    })
    const n = (await getNode(key))!
    expect(n).toMatchObject({ type: 'view', title: '待辦中', tableId: 1 })
    expect(n.lastSyncedAt).toBeTruthy()
    expect((await getMembership(key))!.rowIds).toHaveLength(400) // status option 1
  })

  it('updates the definition and downloads the new rows; flags survive a column reorder', async () => {
    const n = (await getNode(key))!
    await updateView(acc, n, draft({
      title: '已完成',
      columns: [{ columnId: 2, readonly: true, mandatory: true }, { columnId: 3, readonly: false, mandatory: false }],
      filter: [[{ columnId: 2, operator: 'is-equal', value: '@selection-id-3' }], [{ columnId: 2, operator: 'is-equal', value: '@selection-id-2' }]],
    }))
    const v = srv.state.views.find((x: { id: number }) => x.id === n.id)
    expect(v.columnSettings).toEqual([{ columnId: 2, order: 0, readonly: true, mandatory: true }, { columnId: 3, order: 1, readonly: false, mandatory: false }])
    expect((await getNode(key))!.title).toBe('已完成')
    expect((await getMembership(key))!.rowIds).toHaveLength(800) // options 2 or 3
  })

  it('deletes a view: cache and per-view settings go, the table rows stay', async () => {
    const n = (await getNode(key))!
    await setMeta(`freeze:${key}`, 2)
    const rowsBefore = (await getTableRows(acc.id, 1)).length
    await deleteView(acc, n)
    expect(srv.state.views.some((x: { id: number }) => x.id === n.id)).toBe(false)
    expect(await getNode(key)).toBeUndefined()
    expect(await getMembership(key)).toBeUndefined()
    expect(await getMeta(`freeze:${key}`)).toBeUndefined()
    expect((await getTableRows(acc.id, 1)).length).toBe(rowsBefore)
    expect((await getNodes(acc.id)).some((x) => x.key === key)).toBe(false)
  })

  it('needs the manage permission on the view', async () => {
    const v = (await getNode(nodeKey(acc.id, 'view', 5)))!
    const shared: NodeMeta = { ...v, permissions: { read: true, create: false, update: false, delete: false, manage: false } }
    expect(canManageView(v)).toBe(true)
    expect(canManageView(shared)).toBe(false)
    await expect(updateView(acc, shared, draft())).rejects.toThrow('manage')
    await expect(deleteView(acc, shared)).rejects.toThrow('manage')
  })
})
