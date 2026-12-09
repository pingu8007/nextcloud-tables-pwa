import { describe, expect, it } from 'vitest'
import { DB_NAME, getAccounts, getTableRows, openDb } from '../src/lib/db'

describe('IndexedDB upgrade from v1 (with the removed outbox store)', () => {
  it('keeps cached data and drops the outbox store', async () => {
    // create a v1 database the way the previous release did
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('accounts', { keyPath: 'id' })
        db.createObjectStore('nodes', { keyPath: 'key' }).createIndex('acc', 'acc')
        db.createObjectStore('columns', { keyPath: 'key' })
        const rows = db.createObjectStore('rows', { keyPath: 'k' })
        rows.createIndex('table', ['acc', 'tableId'])
        rows.createIndex('acc', 'acc')
        db.createObjectStore('members', { keyPath: 'key' })
        const outbox = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true })
        outbox.createIndex('acc', 'acc')
        outbox.createIndex('table', ['acc', 'tableId'])
        db.createObjectStore('meta')
        req.transaction!.objectStore('accounts').put({ id: 'a@x', userId: 'a' })
        req.transaction!.objectStore('rows').put({ k: 'a@x|1|1', acc: 'a@x', tableId: 1, id: 1, cells: {} })
        req.transaction!.objectStore('outbox').put({ acc: 'a@x', tableId: 1, rowId: 1, kind: 'update' })
      }
      req.onsuccess = () => { req.result.close(); resolve() }
      req.onerror = () => reject(req.error)
    })
    const db = await openDb()
    expect(db.version).toBe(2)
    expect([...db.objectStoreNames]).not.toContain('outbox')
    expect((await getAccounts()).map((a) => a.id)).toEqual(['a@x'])
    expect(await getTableRows('a@x', 1)).toHaveLength(1)
  })
})
