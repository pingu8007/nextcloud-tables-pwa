// Minimal promise wrapper around IndexedDB. Works in window, worker and service worker.
import type { Account, NodeColumns, NodeMeta, StoredRow, ViewMembership } from './types'

export const DB_NAME = 'nc-tables-pwa'
// v2: the offline edit queue ("outbox" store) was removed; edits go to the server directly
const DB_VERSION = 2

export type StoreName = 'accounts' | 'nodes' | 'columns' | 'rows' | 'members' | 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = (ev) => {
      const db = req.result
      if (ev.oldVersion < 1) {
        db.createObjectStore('accounts', { keyPath: 'id' })
        const nodes = db.createObjectStore('nodes', { keyPath: 'key' })
        nodes.createIndex('acc', 'acc')
        db.createObjectStore('columns', { keyPath: 'key' })
        const rows = db.createObjectStore('rows', { keyPath: 'k' })
        rows.createIndex('table', ['acc', 'tableId'])
        rows.createIndex('acc', 'acc')
        db.createObjectStore('members', { keyPath: 'key' })
        db.createObjectStore('meta')
      }
      if (db.objectStoreNames.contains('outbox')) db.deleteObjectStore('outbox')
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
    // an open tab of an older version is still closing its connection (onversionchange
    // above); the open request continues once it has, so just wait
    req.onblocked = () => {}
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

/**
 * Change some fields of an account in one transaction. Use this instead of
 * read + putAccount, which could write back an outdated (already rotated) token.
 * `remove` lists fields to delete. Returns the updated account, or undefined if gone.
 */
export const patchAccount = (id: string, patch: Partial<Account>, remove: (keyof Account)[] = []) =>
  tx('accounts', 'readwrite', async (t) => {
    const store = t.objectStore('accounts')
    const cur = await reqP(store.get(id) as IDBRequest<Account | undefined>)
    if (!cur) return undefined
    const next = { ...cur, ...patch }
    for (const k of remove) delete next[k]
    store.put(next)
    return next
  })

export const getNodes = (acc: string) => getAllByIndex<NodeMeta>('nodes', 'acc', acc)
export const getNode = (key: string) => get<NodeMeta>('nodes', key)
export const getColumns = (key: string) => get<NodeColumns>('columns', key)
export const getMembership = (key: string) => get<ViewMembership>('members', key)

export const getTableRows = (acc: string, tableId: number) =>
  getAllByIndex<StoredRow>('rows', 'table', [acc, tableId])

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return get<T>('meta', key)
}
export async function setMeta(key: string, value: unknown) {
  await put('meta', value, key)
}

/** Remove everything belonging to an account. */
export async function purgeAccount(acc: string) {
  await tx(['accounts', 'nodes', 'columns', 'rows', 'members', 'meta'], 'readwrite', (t) => {
    t.objectStore('accounts').delete(acc)
    // values remembered for "再做一筆" (entry-memory.ts)
    t.objectStore('meta').delete(IDBKeyRange.bound(`entry:${acc}|`, `entry:${acc}|\uffff`))
    const range = IDBKeyRange.bound(`${acc}|`, `${acc}|\uffff`)
    t.objectStore('nodes').delete(range)
    t.objectStore('columns').delete(range)
    t.objectStore('members').delete(range)
    t.objectStore('rows').delete(range)
  })
}

/** Estimated storage usage, for the settings screen. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null
  const e = await navigator.storage.estimate()
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 }
}
