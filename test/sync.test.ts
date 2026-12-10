import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { NetworkError } from '../src/lib/api'
import { on, type BusEvent } from '../src/lib/bus'
import { loginWithAppPassword } from '../src/lib/auth'
import { get, getColumns, getMembership, getNode, getNodes, getTableRows, nodeKey, patchAccount, rowKey } from '../src/lib/db'
import { createRow, deleteRow, updateRow } from '../src/lib/edit'
import { evictNode, mergeCells, removeAccount, syncAccount } from '../src/lib/sync'
import type { Account, StoredRow } from '../src/lib/types'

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

describe('pull details', () => {
  it('a view pull keeps the table-only cells of a row changed on the server', async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
    await ctl('/__ctl/edit', { rowId: 4, columnId: 1, value: '改過的任務' }) // row 4 is in view 5
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'view', 5)] })
    const r = (await get<StoredRow>('rows', rowKey(acc.id, 1, 4)))!
    expect(r.cells[1]).toBe('改過的任務')
    expect(Object.keys(r.cells).length).toBe(7)
  })

  it('does not delete rows locally when the server changed between pages', async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
    const removed = srv.state.rows.find((r: { id: number }) => r.id === 10)
    // delete row 10 on the server right after the first page was served
    const realFetch = globalThis.fetch
    let calls = 0
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const res = await realFetch(...args)
      if (String(args[0]).includes('/tables/1/rows') && ++calls === 1) {
        srv.state.rows = srv.state.rows.filter((r: { id: number }) => r.id !== 10)
      }
      return res
    })
    try {
      await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
    } finally {
      vi.unstubAllGlobals()
    }
    // the shifted pages were detected: nothing deleted this time, no row skipped
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, 10))).toBeTruthy()
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, 500))).toBeTruthy()
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, 501))).toBeTruthy()
    // the next, undisturbed pull removes it
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, 10))).toBeUndefined()
    srv.state.rows.push(removed)
    srv.state.rows.sort((a: { id: number }, b: { id: number }) => a.id - b.id)
  })
})

describe('online editing', () => {
  const tableNode = async () => (await getNode(nodeKey(acc.id, 'table', 1)))!
  const viewNode = async () => (await getNode(nodeKey(acc.id, 'view', 5)))!
  const cols = async (key: string) => (await getColumns(key))!.columns

  beforeEach(async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1), nodeKey(acc.id, 'view', 5)] })
  })

  it('creates, updates and deletes rows on the server and in the cache', async () => {
    const t = await tableNode()
    const c = await cols(t.key)
    const created = await createRow(acc, t, c, { 1: '線上新增', 2: 1, 5: 'true' })
    expect(srv.state.rows.find((r: { id: number }) => r.id === created.id)).toBeTruthy()
    expect((await get<StoredRow>('rows', rowKey(acc.id, 1, created.id)))!.cells[1]).toBe('線上新增')

    await updateRow(acc, t, c, created.id, { 1: '線上修改' })
    expect((await ctl(`/__ctl/row?id=${created.id}`)).data.find((d: { columnId: number }) => d.columnId === 1).value).toBe('線上修改')
    expect((await get<StoredRow>('rows', rowKey(acc.id, 1, created.id)))!.cells[1]).toBe('線上修改')

    await deleteRow(acc, t, created.id)
    expect(srv.state.rows.find((r: { id: number }) => r.id === created.id)).toBeUndefined()
    expect(await get<StoredRow>('rows', rowKey(acc.id, 1, created.id))).toBeUndefined()
  })

  it('views are read-only; a row deleted in the table leaves its views', async () => {
    const t = await tableNode()
    const v = await viewNode()
    await expect(createRow(acc, v, await cols(v.key), { 1: 'x' })).rejects.toThrow('read-only')
    const created = await createRow(acc, t, await cols(t.key), { 1: '表格中新增', 2: 2 })
    await syncAccount(acc.id, { pull: [v.key] })
    expect((await getMembership(v.key))!.rowIds).toContain(created.id)
    await expect(deleteRow(acc, v, created.id)).rejects.toThrow('read-only')
    expect(srv.state.rows.find((r: { id: number }) => r.id === created.id)).toBeTruthy()
    await deleteRow(acc, t, created.id)
    expect((await getMembership(v.key))!.rowIds).not.toContain(created.id)
  })

  it('only sends changed cells, so another column changed on the server survives', async () => {
    const t = await tableNode()
    await ctl('/__ctl/edit', { rowId: 30, columnId: 3, value: 1 })
    await updateRow(acc, t, await cols(t.key), 30, { 1: '只改任務' })
    const r = await ctl('/__ctl/row?id=30')
    expect(r.data.find((d: { columnId: number }) => d.columnId === 1).value).toBe('只改任務')
    expect(r.data.find((d: { columnId: number }) => d.columnId === 3).value).toBe(1)
  })

  it('fails without changing the cache when the server is unreachable', async () => {
    const t = await tableNode()
    const before = (await get<StoredRow>('rows', rowKey(acc.id, 1, 50)))!
    await patchAccount(acc.id, { server: 'http://127.0.0.1:1' })
    const a = (await get<Account>('accounts', acc.id))!
    await expect(updateRow(a, t, await cols(t.key), 50, { 1: 'x' })).rejects.toBeInstanceOf(NetworkError)
    expect((await get<StoredRow>('rows', rowKey(acc.id, 1, 50)))!.cells[1]).toBe(before.cells[1])
    await patchAccount(acc.id, { server: srv.url })
  })

  it('a sync that cannot reach the server reports it, and a later sync clears it', async () => {
    const events: BusEvent[] = []
    const off = on((e) => { if (e.type === 'sync' && e.acc === acc.id && !e.running) events.push(e) })
    try {
      await patchAccount(acc.id, { server: 'http://127.0.0.1:1' })
      await expect(syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })).rejects.toBeInstanceOf(NetworkError)
      expect(events.at(-1)).toMatchObject({ unreachable: true, error: '無法連線到伺服器' })
      await patchAccount(acc.id, { server: srv.url })
      await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
      expect(events.at(-1)!.type === 'sync' && events.at(-1)!.unreachable).toBeFalsy()
    } finally {
      off()
      await patchAccount(acc.id, { server: srv.url })
    }
  })
})

describe('review 2 fixes', () => {
  it('learns the user id of an app-password login by e-mail from its own tables', async () => {
    const a = await loginWithAppPassword(srv.url, 'alice@example.com', 'app-pass-1')
    expect(a.loginName).toBe('alice@example.com')
    expect(a.userId).toBe('alice')
    await removeAccount(a.id)
    expect(await get<Account>('accounts', a.id)).toBeUndefined()
  })

  it('drops a cleared cell of an answered column but keeps cells of other columns', () => {
    const merged = mergeCells({ 1: 'a', 6: 50, 8: [{ id: 'bob', type: 0 }] }, { 1: 'b' }, new Set([1, 8]))
    expect(merged).toEqual({ 1: 'b', 6: 50 })
  })

  it('a view download whose pages shifted keeps the previous members and no duplicates', async () => {
    const view = srv.state.views[0]
    const saved = { filter: view.filter }
    view.filter = [] // all 1200 rows: three pages
    try {
      await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'view', 5)] })
      expect((await getMembership(nodeKey(acc.id, 'view', 5)))!.rowIds).toHaveLength(1200)
      const removed = srv.state.rows.find((r: { id: number }) => r.id === 10)
      const realFetch = globalThis.fetch
      let calls = 0
      vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
        const res = await realFetch(...args)
        if (String(args[0]).includes('/views/5/rows') && ++calls === 1) {
          srv.state.rows = srv.state.rows.filter((r: { id: number }) => r.id !== 10)
        }
        return res
      })
      try {
        await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'view', 5)] })
      } finally {
        vi.unstubAllGlobals()
      }
      const ids = (await getMembership(nodeKey(acc.id, 'view', 5)))!.rowIds
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toContain(10) // kept until a download without shifts
      srv.state.rows.push(removed)
      srv.state.rows.sort((a: { id: number }, b: { id: number }) => a.id - b.id)
    } finally {
      view.filter = saved.filter
      await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'view', 5)] })
    }
  })

  it('keeps the OCS flag on a server error and sets it only when API v1 answers', async () => {
    await patchAccount(acc.id, { ocsAvailable: true, ocsCheckedAt: Date.now() })
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) =>
      String(args[0]).includes('/ocs/') ? new Response('{}', { status: 503 }) : realFetch(...args))
    try {
      await syncAccount(acc.id, { nav: true })
      expect((await get<Account>('accounts', acc.id))!.ocsAvailable).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
    // the stock mock answers OCS with 404 and API v1 works: OCS is really unavailable
    await syncAccount(acc.id, { nav: true })
    expect((await get<Account>('accounts', acc.id))!.ocsAvailable).toBe(false)
  })

  it('clearing a cached table makes the next open download it again', async () => {
    await syncAccount(acc.id, { pull: [nodeKey(acc.id, 'table', 1)] })
    const node = (await getNode(nodeKey(acc.id, 'table', 1)))!
    expect(node.lastSyncedAt).toBeTruthy()
    await evictNode(node)
    expect((await getNode(node.key))!.lastSyncedAt).toBeUndefined()
    expect(await getColumns(node.key)).toBeUndefined()
  })
})

