import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { loginWithAppPassword } from '../src/lib/auth'
import { get, getAll, getNodes, getTableRows, getMembership, nodeKey, rowKey } from '../src/lib/db'
import { enqueueCreate, enqueueDelete, enqueueUpdate, overlay, resolveConflict } from '../src/lib/outbox'
import { syncAccount } from '../src/lib/sync'
import type { Account, Op, StoredRow, UpdateOp } from '../src/lib/types'

let srv: { server: import('node:http').Server; state: ReturnType<typeof createState>; url: string }
let acc: Account

beforeAll(async () => {
  srv = await startMockServer({ state: createState() })
  acc = await loginWithAppPassword(srv.url, 'alice', 'app-pass-1')
})
afterAll(() => srv.server.close())

const ctl = (path: string, body?: unknown) =>
  fetch(srv.url + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined }).then((r) => r.json())

describe('login', () => {
  it('rejects a wrong app password', async () => {
    await expect(loginWithAppPassword(srv.url, 'alice', 'nope')).rejects.toMatchObject({ status: 401 })
  })
})

describe('nav + pull', () => {
  it('lists tables and views via API v1 when OCS is unavailable', async () => {
    await syncAccount(acc.id, { nav: true })
    const nodes = await getNodes(acc.id)
    expect(nodes.map((n) => n.key).sort()).toEqual([nodeKey(acc.id, 'table', 1), nodeKey(acc.id, 'view', 5)].sort())
    const a = await get<Account>('accounts', acc.id)
    expect(a!.ocsAvailable).toBe(false)
  })
  it('pulls a 1200-row table in pages and a view with membership', async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1), nodeKey(acc.id, 'view', 5)] })
    expect(await getTableRows(acc.id, 1)).toHaveLength(1200)
    const m = await getMembership(nodeKey(acc.id, 'view', 5))
    expect(m!.rowIds.length).toBe(400)
    expect(srv.state.log.filter((l: string) => l.includes('/tables/1/rows')).length).toBe(3) // 500+500+200
    // view rows carry only 4 columns but must not wipe the table's other cells
    const r = await get<StoredRow>('rows', rowKey(acc.id, 1, 2))
    expect(Object.keys(r!.cells).length).toBe(7)
  })
})

describe('outbox', () => {
  beforeEach(async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
  })

  it('coalesces repeated edits and drops reverted ones', async () => {
    const server = (await get<StoredRow>('rows', rowKey(acc.id, 1, 10)))!
    await enqueueUpdate(acc.id, 1, undefined, 10, { 1: 'A' }, server)
    await enqueueUpdate(acc.id, 1, undefined, 10, { 1: 'B', 3: 5 }, server)
    let ops = (await getAll<Op>('outbox')).filter((o) => o.rowId === 10)
    expect(ops).toHaveLength(1)
    expect((ops[0] as UpdateOp).cells).toEqual({ 1: 'B', 3: 5 })
    await enqueueUpdate(acc.id, 1, undefined, 10, { 1: server.cells[1], 3: server.cells[3] }, server)
    ops = (await getAll<Op>('outbox')).filter((o) => o.rowId === 10)
    expect(ops).toHaveLength(0)
  })

  it('pushes offline create + edit + delete in order and remaps temp ids', async () => {
    const temp = await enqueueCreate(acc.id, 1, undefined, { 1: '離線新增', 2: 1 })
    await enqueueUpdate(acc.id, 1, undefined, temp, { 3: 4 }, null) // merges into the create
    const server = (await get<StoredRow>('rows', rowKey(acc.id, 1, 20)))!
    await enqueueUpdate(acc.id, 1, undefined, 20, { 1: '已修改' }, server)
    await enqueueDelete(acc.id, 1, undefined, 21)
    const ops = await getAll<Op>('outbox')
    expect(ops.map((o) => o.kind)).toEqual(['create', 'update', 'delete'])
    // local overlay shows the new row and hides the deleted one
    const view = overlay(await getTableRows(acc.id, 1), ops, 'alice')
    expect(view.find((r) => r.id === temp)?.cells[3]).toBe(4)
    expect(view.find((r) => r.id === 21)).toBeUndefined()

    await syncAccount(acc.id, { pushOnly: true })
    expect(await getAll<Op>('outbox')).toHaveLength(0)
    const created = srv.state.rows.find((r: { data: { columnId: number; value: unknown }[] }) => r.data.some((d) => d.value === '離線新增'))
    expect(created.data.find((d: { columnId: number }) => d.columnId === 3).value).toBe(4)
    expect(srv.state.rows.find((r: { id: number }) => r.id === 21)).toBeUndefined()
    expect((await ctl('/__ctl/row?id=20')).data[0].value).toBe('已修改')
    // pushed rows were pulled back
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, created.id))).toBeTruthy()
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, 21))).toBeUndefined()
  })

  it('detects a conflicting remote edit and resolves with "mine"', async () => {
    const server = (await get<StoredRow>('rows', rowKey(acc.id, 1, 30)))!
    await enqueueUpdate(acc.id, 1, undefined, 30, { 1: '我的版本' }, server)
    await ctl('/__ctl/edit', { rowId: 30, columnId: 1, value: 'Bob 的版本' })
    await syncAccount(acc.id, { pushOnly: true })
    const [op] = await getAll<UpdateOp>('outbox')
    expect(op.status).toBe('conflict')
    expect(op.server!.cells[1]).toBe('Bob 的版本')
    await resolveConflict(op, 'mine')
    await syncAccount(acc.id, { pushOnly: true })
    expect(await getAll<Op>('outbox')).toHaveLength(0)
    expect((await ctl('/__ctl/row?id=30')).data[0].value).toBe('我的版本')
  })

  it('does not flag a conflict when another column changed remotely', async () => {
    const server = (await get<StoredRow>('rows', rowKey(acc.id, 1, 40)))!
    await enqueueUpdate(acc.id, 1, undefined, 40, { 1: '只改任務' }, server)
    await ctl('/__ctl/edit', { rowId: 40, columnId: 3, value: 1 })
    await syncAccount(acc.id, { pushOnly: true })
    expect(await getAll<Op>('outbox')).toHaveLength(0)
    const r = await ctl('/__ctl/row?id=40')
    expect(r.data.find((d: { columnId: number }) => d.columnId === 1).value).toBe('只改任務')
    expect(r.data.find((d: { columnId: number }) => d.columnId === 3).value).toBe(1)
  })

  it('keeps ops pending when the server is unreachable', async () => {
    const server = (await get<StoredRow>('rows', rowKey(acc.id, 1, 50)))!
    await enqueueUpdate(acc.id, 1, undefined, 50, { 1: 'x' }, server)
    const saved = acc.server
    const a = (await get<Account>('accounts', acc.id))!
    a.server = 'http://127.0.0.1:1'
    const { putAccount } = await import('../src/lib/db')
    await putAccount(a)
    await expect(syncAccount(acc.id, { pushOnly: true })).rejects.toThrow()
    expect((await getAll<Op>('outbox'))[0].status).toBe('pending')
    a.server = saved
    await putAccount(a)
    await syncAccount(acc.id, { pushOnly: true })
    expect(await getAll<Op>('outbox')).toHaveLength(0)
  })
})
