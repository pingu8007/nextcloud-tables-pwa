// Minimal promise wrapper around IndexedDB. Works in window, worker and service worker.
import type { Account, NodeColumns, NodeMeta, Op, StoredRow, ViewMembership } from './types'

export const DB_NAME = 'nc-tables-pwa'
const DB_VERSION = 1

export type StoreName = 'accounts' | 'nodes' | 'columns' | 'rows' | 'members' | 'outbox' | 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('accounts', { keyPath: 'id' })
      const nodes = db.createObjectStore('nodes', { keyPath: 'key' })
      nodes.createIndex('acc', 'acc')
      db.createObjectStore('columns', { keyPath: 'key' })
      const rows = db.createObjectStore('rows', { keyPath: 'k' })
      rows.createIndex('table', ['acc', 'tableId'])
      rows.createIndex('acc', 'acc')
      db.createObjectStore('members', { keyPath: 'key' })
      const outbox = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true })
      outbox.createIndex('acc', 'acc')
      outbox.createIndex('table', ['acc', 'tableId'])
      db.createObjectStore('meta')
    }
    req.onsuccess = () => {
      const db = req.result
      // another tab upgraded the schema: drop our handle so it can proceed
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'))
  })
  return dbPromise
}

export function reqP<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Run `fn` inside one transaction and resolve with its return value once the
 * transaction has committed. Do not await non-IDB promises inside `fn`.
 */
export async function tx<T>(
  stores: StoreName | StoreName[],
  mode: IDBTransactionMode,
  fn: (t: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  const db = await openDb()
  const t = db.transaction(stores, mode)
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('transaction aborted'))
  })
  let result: T
  try {
    result = await fn(t)
  } catch (e) {
    try { t.abort() } catch { /* already finished */ }
    throw e
  }
  await done
  return result
}

export const get = <T>(store: StoreName, key: IDBValidKey) =>
  tx(store, 'readonly', (t) => reqP(t.objectStore(store).get(key) as IDBRequest<T | undefined>))

export const getAll = <T>(store: StoreName) =>
  tx(store, 'readonly', (t) => reqP(t.objectStore(store).getAll() as IDBRequest<T[]>))

export const getAllByIndex = <T>(store: StoreName, index: string, key: IDBValidKey | IDBKeyRange) =>
  tx(store, 'readonly', (t) => reqP(t.objectStore(store).index(index).getAll(key) as IDBRequest<T[]>))

export const put = (store: StoreName, value: unknown, key?: IDBValidKey) =>
  tx(store, 'readwrite', (t) => reqP(t.objectStore(store).put(value, key)))

export const del = (store: StoreName, key: IDBValidKey | IDBKeyRange) =>
  tx(store, 'readwrite', (t) => reqP(t.objectStore(store).delete(key)))

// ---- typed helpers ----

export const nodeKey = (acc: string, type: 'table' | 'view', id: number) =>
  `${acc}|${type === 'table' ? 't' : 'v'}|${id}`
export const rowKey = (acc: string, tableId: number, rowId: number) => `${acc}|${tableId}|${rowId}`

export const getAccounts = () => getAll<Account>('accounts')
export const getAccount = (id: string) => get<Account>('accounts', id)
export const putAccount = (a: Account) => put('accounts', a)

export const getNodes = (acc: string) => getAllByIndex<NodeMeta>('nodes', 'acc', acc)
export const getNode = (key: string) => get<NodeMeta>('nodes', key)
export const getColumns = (key: string) => get<NodeColumns>('columns', key)
export const getMembership = (key: string) => get<ViewMembership>('members', key)

export const getTableRows = (acc: string, tableId: number) =>
  getAllByIndex<StoredRow>('rows', 'table', [acc, tableId])

export const getOpsForTable = (acc: string, tableId: number) =>
  getAllByIndex<Op>('outbox', 'table', [acc, tableId])

export const getOpsForAccount = (acc: string) => getAllByIndex<Op>('outbox', 'acc', acc)

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return get<T>('meta', key)
}
export async function setMeta(key: string, value: unknown) {
  await put('meta', value, key)
}

/** Remove everything belonging to an account. */
export async function purgeAccount(acc: string) {
  await tx(['accounts', 'nodes', 'columns', 'rows', 'members', 'outbox'], 'readwrite', async (t) => {
    t.objectStore('accounts').delete(acc)
    const range = IDBKeyRange.bound(`${acc}|`, `${acc}|\uffff`)
    t.objectStore('nodes').delete(range)
    t.objectStore('columns').delete(range)
    t.objectStore('members').delete(range)
    t.objectStore('rows').delete(range)
    const keys = await reqP(t.objectStore('outbox').index('acc').getAllKeys(acc))
    for (const k of keys) t.objectStore('outbox').delete(k)
  })
}

/** Estimated storage usage, for the settings screen. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null
  const e = await navigator.storage.estimate()
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 }
}
