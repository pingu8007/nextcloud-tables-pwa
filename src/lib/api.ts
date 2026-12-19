// Nextcloud Tables API client.
//
// Cross-origin notes (verified against nextcloud/server and nextcloud/tables sources):
// - Tables API v1 (/index.php/apps/tables/api/1/...) is annotated #[CORS] and answers
//   preflight requests. CORSMiddleware only accepts HTTP Basic auth there (unless the
//   OCS-APIRequest header is sent, which the v1 preflight does not allow). Both app
//   passwords and OAuth access tokens are app tokens, so Basic `user:token` works for both.
// - OCS endpoints (Tables API v2) and the OAuth token endpoint have no CORS headers on a
//   stock server. They are only used when a reverse proxy adds them (see README).
import { addressSpaceInit } from './local-network'
import type { Account, Column, NodeMeta, Permissions, StoredRow } from './types'
import { nodeKey, rowKey } from './db'

export class HttpError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message)
    this.name = 'HttpError'
  }
}

/** Thrown when the request never reached the server (offline, DNS, CORS, TLS). */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

export const isAuthError = (e: unknown) => e instanceof HttpError && e.status === 401

export function normalizeServer(input: string): string {
  let s = input.trim()
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  const u = new URL(s)
  // strip a pasted /index.php/... or /apps/... suffix
  let path = u.pathname.replace(/\/(index\.php|apps|login|ocs)(\/.*)?$/, '')
  path = path.replace(/\/+$/, '')
  return `${u.protocol}//${u.host}${path}`
}

const basic = (user: string, secret: string) => {
  const bytes = new TextEncoder().encode(`${user}:${secret}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return 'Basic ' + btoa(bin)
}

export interface RequestOpts {
  method?: string
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

/**
 * Low-level request with credentials supplied by the caller (no refresh logic).
 * `session` = same-origin request in the Nextcloud app build: the login cookies
 * authenticate, and `OCS-APIRequest: true` satisfies Nextcloud's CSRF check
 * (Request::passesCSRFCheck). Never rely on a requesttoken there: on a failed
 * CSRF check CORSMiddleware logs the whole session out.
 */
export async function rawRequest(
  server: string,
  user: string,
  secret: string,
  path: string,
  opts: RequestOpts = {},
  extraHeaders: Record<string, string> = {},
  session = false,
): Promise<unknown> {
  const headers: Record<string, string> = session
    ? { 'OCS-APIRequest': 'true', Accept: 'application/json', ...extraHeaders }
    : { Authorization: basic(user, secret), Accept: 'application/json', ...extraHeaders }
  let body: string | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30000)
  opts.signal?.addEventListener('abort', () => ctrl.abort(), { once: true })
  let res: Response
  try {
    res = await fetch(server + path, {
      method: opts.method ?? 'GET',
      headers,
      body,
      // cross-origin builds never send Nextcloud session cookies
      credentials: session ? 'same-origin' : 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: ctrl.signal,
      // Chrome's Local Network Access: an http:// server on a private address needs this
      ...addressSpaceInit(server),
    } as RequestInit)
  } catch (e) {
    throw new NetworkError((e as Error).message || 'network error')
  } finally {
    clearTimeout(timer)
  }
  const text = await res.text()
  let data: unknown = text
  try { data = text ? JSON.parse(text) : null } catch { /* keep text */ }
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'message' in data)
      ? String((data as { message: unknown }).message)
      : `HTTP ${res.status}`
    throw new HttpError(res.status, msg, data)
  }
  return data
}

/** Supplies a valid secret for an account; implemented in auth.ts (handles refresh). */
export type SecretProvider = (acc: Account, forceRefresh?: boolean) => Promise<string>

export class TablesClient {
  constructor(private acc: Account, private secret: SecretProvider) {}

  private async req<T>(path: string, opts: RequestOpts = {}, headers?: Record<string, string>): Promise<T> {
    const session = this.acc.authType === 'session'
    const s = session ? '' : await this.secret(this.acc)
    // Basic auth with an app token must use the token's login name (Session::validateTokenLoginName),
    // which can differ from the user id (login by e-mail, LDAP attribute)
    const name = this.acc.loginName || this.acc.userId
    try {
      return await rawRequest(this.acc.server, name, s, path, opts, headers, session) as T
    } catch (e) {
      if (isAuthError(e) && this.acc.authType === 'oauth') {
        // access token may have been revoked/expired early; refresh once
        const s2 = await this.secret(this.acc, true)
        return await rawRequest(this.acc.server, name, s2, path, opts, headers) as T
      }
      throw e
    }
  }

  private v1 = '/index.php/apps/tables/api/1'

  listTables() { return this.req<ApiTable[]>(`${this.v1}/tables`) }
  listViews(tableId: number) { return this.req<ApiView[]>(`${this.v1}/tables/${tableId}/views`) }
  getView(viewId: number) { return this.req<ApiView>(`${this.v1}/views/${viewId}`) }
  tableColumns(tableId: number) { return this.req<Column[]>(`${this.v1}/tables/${tableId}/columns`) }
  viewColumns(viewId: number) { return this.req<Column[]>(`${this.v1}/views/${viewId}/columns`) }
  tableRows(tableId: number, limit: number, offset: number, signal?: AbortSignal) {
    return this.req<ApiRow[]>(`${this.v1}/tables/${tableId}/rows?limit=${limit}&offset=${offset}`, { signal, timeoutMs: 60000 })
  }
  viewRows(viewId: number, limit: number, offset: number, signal?: AbortSignal) {
    return this.req<ApiRow[]>(`${this.v1}/views/${viewId}/rows?limit=${limit}&offset=${offset}`, { signal, timeoutMs: 60000 })
  }
  getRow(rowId: number) { return this.req<ApiRow>(`${this.v1}/rows/${rowId}`) }
  createRowInTable(tableId: number, data: Record<string, unknown>) {
    return this.req<ApiRow>(`${this.v1}/tables/${tableId}/rows`, { method: 'POST', body: { data } })
  }
  updateRow(rowId: number, data: Record<string, unknown>) {
    return this.req<ApiRow>(`${this.v1}/rows/${rowId}`, { method: 'PUT', body: { data } })
  }
  deleteRow(rowId: number) {
    return this.req<ApiRow>(`${this.v1}/rows/${rowId}`, { method: 'DELETE' })
  }

  // ---- structure (needs the manage permission on the table, except creating one) ----
  createTable(title: string, emoji: string | null, template: string) {
    return this.req<ApiTable>(`${this.v1}/tables`, { method: 'POST', body: { title, emoji, template } })
  }
  createView(tableId: number, title: string, emoji: string | null) {
    return this.req<ApiView>(`${this.v1}/tables/${tableId}/views`, { method: 'POST', body: { title, emoji } })
  }
  /** v1 changes only the keys in `data`. */
  updateView(viewId: number, data: Record<string, unknown>) {
    return this.req<ApiView>(`${this.v1}/views/${viewId}`, { method: 'PUT', body: { data } })
  }
  deleteTable(tableId: number) {
    return this.req<ApiTable>(`${this.v1}/tables/${tableId}`, { method: 'DELETE' })
  }
  deleteView(viewId: number) {
    return this.req<ApiView>(`${this.v1}/views/${viewId}`, { method: 'DELETE' })
  }
  getColumn(columnId: number) { return this.req<Column>(`${this.v1}/columns/${columnId}`) }
  createColumn(tableId: number, body: Record<string, unknown>) {
    return this.req<Column>(`${this.v1}/tables/${tableId}/columns`, { method: 'POST', body })
  }
  /** v1 overwrites most fields that are missing: send the whole column (see structure.ts). */
  updateColumn(columnId: number, body: Record<string, unknown>) {
    return this.req<Column>(`${this.v1}/columns/${columnId}`, { method: 'PUT', body })
  }
  deleteColumn(columnId: number) {
    return this.req<Column>(`${this.v1}/columns/${columnId}`, { method: 'DELETE' })
  }
  /**
   * API v2 (OCS) table update: description and column order, which v1 cannot set. Fields
   * left out are kept. Cross-origin it needs CORS for OCS (see ocsInit).
   */
  async updateTableV2(tableId: number, body: { description?: string; columnSettings?: { columnId: number; order: number }[] }) {
    const r = await this.req<{ ocs: { data: ApiTable } }>(`/ocs/v2.php/apps/tables/api/2/tables/${tableId}?format=json`,
      { method: 'PUT', body }, { 'OCS-APIRequest': 'true' })
    return r.ocs.data
  }
  /** Favorites exist only in API v2 (OCS). nodeType: 0 table, 1 view. */
  async setFavorite(nodeType: 0 | 1, nodeId: number, on: boolean) {
    await this.req<unknown>(`/ocs/v2.php/apps/tables/api/2/favorites/${nodeType}/${nodeId}?format=json`,
      { method: on ? 'POST' : 'DELETE' }, { 'OCS-APIRequest': 'true' })
  }
  // ---- shares (listing and changing them needs the manage permission) ----
  listShares(nodeType: 'table' | 'view', nodeId: number) {
    return this.req<ApiShare[]>(`${this.v1}/${nodeType}s/${nodeId}/shares`)
  }
  createShare(body: { nodeType: 'table' | 'view'; nodeId: number; receiver: string; receiverType: 'user' | 'group' } & SharePermissions) {
    return this.req<ApiShare>(`${this.v1}/shares`, { method: 'POST', body })
  }
  updateSharePermission(shareId: number, permissionType: SharePermission, permissionValue: boolean) {
    return this.req<ApiShare>(`${this.v1}/shares/${shareId}`, { method: 'PUT', body: { permissionType, permissionValue } })
  }
  deleteShare(shareId: number) {
    return this.req<ApiShare>(`${this.v1}/shares/${shareId}`, { method: 'DELETE' })
  }
  /** Users and groups to share with (OCS; cross-origin it needs CORS for OCS). */
  async searchSharees(search: string) {
    const q = new URLSearchParams({ search, itemType: 'tables', itemId: '', limit: '10', format: 'json' })
    q.append('shareTypes[]', '0'); q.append('shareTypes[]', '1')
    const r = await this.req<{ ocs: { data: { id: string; label: string; source: string }[] } }>(
      `/ocs/v2.php/core/autocomplete/get?${q}`, {}, { 'OCS-APIRequest': 'true' })
    return r.ocs.data
      .filter((x) => x.source === 'users' || x.source === 'groups')
      .map((x) => ({ id: x.id, label: x.label, type: x.source === 'users' ? 'user' as const : 'group' as const }))
  }

  /** v1 treats a missing `archived` as false, so every field is always sent. */
  updateTable(tableId: number, t: { title: string; emoji: string | null; archived: boolean }) {
    return this.req<ApiTable>(`${this.v1}/tables/${tableId}`, { method: 'PUT', body: t })
  }

  /**
   * Tables API v2 index (tables + views shared directly with the user). Cross-origin it only
   * works when the reverse proxy adds CORS headers for /ocs/v2.php/apps/tables/.
   * - 'unavailable': blocked (network/CORS) or answered 403/404/405. A blocked request looks
   *   the same as being offline; the caller decides after trying API v1.
   * - 'transient': throttled or a server error; try again next time.
   */
  async ocsInit(): Promise<{ status: 'ok'; tables: ApiTable[]; views: ApiView[] } | { status: 'unavailable' | 'transient' }> {
    try {
      const r = await this.req<{ ocs: { data: { tables: ApiTable[]; views: ApiView[] } } }>(
        '/ocs/v2.php/apps/tables/api/2/init?format=json', { timeoutMs: 15000 }, { 'OCS-APIRequest': 'true' })
      return { status: 'ok', ...r.ocs.data }
    } catch (e) {
      if (e instanceof NetworkError) return { status: 'unavailable' }
      if (e instanceof HttpError && e.status !== 401) {
        return e.status === 429 || e.status >= 500 ? { status: 'transient' } : { status: 'unavailable' }
      }
      throw e
    }
  }
}

// ---- API shapes (subset) ----

export interface ApiPermissions extends Permissions {}

export interface ApiView {
  id: number
  title: string
  emoji: string | null
  tableId: number
  ownership: string
  ownerDisplayName: string | null
  description: string | null
  columns?: number[]
  columnSettings?: { columnId: number; order: number; readonly: boolean; mandatory: boolean }[]
  sort: { columnId: number; mode: 'ASC' | 'DESC' }[] | null
  filter: { columnId: number; operator: string; value: unknown }[][] | null
  isShared: boolean
  favorite?: boolean
  onSharePermissions: ApiPermissions | null
  rowsCount: number
  createdBy?: string
  createdAt?: string
  lastEditBy?: string
  lastEditAt?: string
}

export interface ApiTable {
  id: number
  title: string
  emoji: string | null
  ownership: string
  ownerDisplayName: string
  description: string
  archived: boolean
  favorite: boolean
  isShared: boolean
  onSharePermissions: ApiPermissions | null
  rowsCount: number
  views?: ApiView[]
  createdBy?: string
  createdAt?: string
  lastEditBy?: string
  lastEditAt?: string
  columnOrder?: { columnId: number; order: number }[]
  sort?: { columnId: number; mode: 'ASC' | 'DESC' }[] | null
}

export type SharePermission = 'read' | 'create' | 'update' | 'delete' | 'manage'
export interface SharePermissions {
  permissionRead: boolean; permissionCreate: boolean; permissionUpdate: boolean; permissionDelete: boolean; permissionManage: boolean
}
export interface ApiShare extends SharePermissions {
  id: number
  nodeId: number
  nodeType: string
  sender: string
  receiver: string
  receiverDisplayName: string | null
  receiverType: string // user | group | circle | link | remote
  createdAt: string
  lastEditAt: string
}

export interface ApiRow {
  id: number
  tableId: number
  createdBy: string
  createdAt: string
  lastEditBy: string
  lastEditAt: string
  data: { columnId: number; value: unknown }[] | null
}

// ---- mappers ----

const ALL: Permissions = { read: true, create: true, update: true, delete: true, manage: true }

/**
 * Effective permissions, following the Tables web frontend (permissionsMixin.js):
 * share permissions only apply to elements shared with the user. The owner, and
 * anyone with manage rights, may do everything. Tables reports read-only
 * onSharePermissions even for the owner's unshared tables. null = everything.
 */
export function effectivePermissions(userId: string, el: { isShared: boolean; ownership: string; onSharePermissions: ApiPermissions | null }): Permissions | null {
  if (!el.isShared || el.ownership === userId) return null
  const p = el.onSharePermissions
  if (!p) return null
  return p.manage ? ALL : p
}

export function toStoredRow(acc: string, r: ApiRow): StoredRow {
  const cells: Record<number, unknown> = {}
  for (const c of r.data ?? []) cells[c.columnId] = c.value
  return {
    k: rowKey(acc, r.tableId, r.id),
    acc,
    tableId: r.tableId,
    id: r.id,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    lastEditBy: r.lastEditBy,
    lastEditAt: r.lastEditAt,
    cells,
  }
}

export function tableToNode(acc: string, userId: string, t: ApiTable, prev?: NodeMeta): NodeMeta {
  return {
    key: nodeKey(acc, 'table', t.id),
    acc,
    type: 'table',
    id: t.id,
    tableId: t.id,
    title: t.title,
    emoji: t.emoji,
    description: t.description ?? null,
    ownership: t.ownership,
    ownerDisplayName: t.ownerDisplayName,
    isShared: t.isShared,
    archived: !!t.archived,
    favorite: !!t.favorite,
    permissions: effectivePermissions(userId, t),
    rowsCount: t.rowsCount ?? prev?.rowsCount ?? 0,
    columnOrder: t.columnOrder ?? prev?.columnOrder,
    createdBy: t.createdBy ?? prev?.createdBy, createdAt: t.createdAt ?? prev?.createdAt,
    lastEditBy: t.lastEditBy ?? prev?.lastEditBy, lastEditAt: t.lastEditAt ?? prev?.lastEditAt,
    sort: t.sort ?? [],
    offline: prev?.offline ?? false,
    lastSyncedAt: prev?.lastSyncedAt,
    lastOpenedAt: prev?.lastOpenedAt,
    syncError: prev?.syncError,
  }
}

export function viewToNode(acc: string, userId: string, v: ApiView, prev?: NodeMeta): NodeMeta {
  return {
    key: nodeKey(acc, 'view', v.id),
    acc,
    type: 'view',
    id: v.id,
    tableId: v.tableId,
    title: v.title,
    emoji: v.emoji,
    description: v.description ?? null,
    ownership: v.ownership,
    ownerDisplayName: v.ownerDisplayName,
    isShared: v.isShared,
    archived: false,
    favorite: !!v.favorite,
    permissions: effectivePermissions(userId, v),
    rowsCount: v.rowsCount ?? 0,
    filter: (v.filter ?? []) as NodeMeta['filter'],
    sort: v.sort ?? [],
    columnIds: v.columns,
    columnSettings: v.columnSettings,
    createdBy: v.createdBy ?? prev?.createdBy, createdAt: v.createdAt ?? prev?.createdAt,
    lastEditBy: v.lastEditBy ?? prev?.lastEditBy, lastEditAt: v.lastEditAt ?? prev?.lastEditAt,
    offline: prev?.offline ?? false,
    lastSyncedAt: prev?.lastSyncedAt,
    lastOpenedAt: prev?.lastOpenedAt,
    syncError: prev?.syncError,
  }
}

/**
 * The user id of an app-password account, when it can be learned without OCS: tables
 * the user owns and has not shared carry the owner's user id. null if there is none.
 */
export function ownUserIdFromTables(tables: ApiTable[]): string | null {
  return tables.find((t) => !t.isShared)?.ownership ?? null
}
