// Changes to the structure of tables (title, emoji, archive state; columns later). Like
// row edits they need a connection and go to the server at once; the cache is updated
// from the server's answer, then a sync brings the rest (views, row counts) up to date.
//
// Deleting a table removes all its rows, columns and views on the server, and Tables has no
// trash to restore them from: the UI offers it only after "允許刪除" is turned on in the
// settings, with the table's name typed to confirm.
import { tableToNode, viewToNode } from './api'
import { clientFor } from './auth'
import { emit } from './bus'
import { getNodes, nodeKey, reqP, tx } from './db'
import { assertSessionUser, gcTable, syncAccount, withSyncLock } from './sync'
import type { Account, Column, FilterRule, NodeColumns, NodeMeta, SelectionOption, SortRule, StoredRow } from './types'

/** Templates of Tables 2.5 (TableTemplateService); 'custom' is an empty table. */
export const TABLE_TEMPLATES = [
  { name: 'custom', label: '空白表格', emoji: '' },
  { name: 'todo', label: '待辦清單', emoji: '✅' },
  { name: 'members', label: '成員', emoji: '🫂' },
  { name: 'customers', label: '客戶', emoji: '💼' },
  { name: 'vacation-requests', label: '休假申請', emoji: '🏝' },
  { name: 'weight', label: '體重記錄', emoji: '📉' },
] as const

/** Whether the user may change the structure of a node (owner, or shared with manage). */
export const canManage = (node: NodeMeta) => node.type === 'table' && (!node.permissions || node.permissions.manage)

async function before(acc: Account) {
  // Nextcloud app build: never write with another user's session
  if (acc.authType === 'session') await assertSessionUser(acc)
}

async function storeNode(acc: Account, n: NodeMeta) {
  await tx('nodes', 'readwrite', async (t) => {
    const prev = await reqP(t.objectStore('nodes').get(n.key) as IDBRequest<NodeMeta | undefined>)
    // fields the answer lacks keep their cached value
    const merged: Record<string, unknown> = { ...prev }
    for (const [k, v] of Object.entries(n)) if (v !== undefined) merged[k] = v
    t.objectStore('nodes').put(prev ? { ...merged, offline: prev.offline, lastSyncedAt: prev.lastSyncedAt } : n)
  })
  emit({ type: 'nodes', acc: acc.id })
}

/** Create a table and download it; resolves with its node key. */
export async function createTable(acc: Account, title: string, emoji: string, template: string): Promise<string> {
  await before(acc)
  const t = await clientFor(acc).createTable(title.trim(), emoji.trim() || null, template)
  const node = tableToNode(acc.id, acc.userId, t)
  await storeNode(acc, node)
  // a template brings columns and rows: fetch them, and refresh the list in the same run
  await syncAccount(acc.id, { nav: true, pull: [node.key], wait: true }).catch(() => {})
  return nodeKey(acc.id, 'table', t.id)
}

export async function updateTable(acc: Account, node: NodeMeta, patch: Partial<{ title: string; emoji: string; archived: boolean }>): Promise<void> {
  if (!canManage(node)) throw new Error('no manage permission')
  await before(acc)
  const t = await clientFor(acc).updateTable(node.id, {
    title: (patch.title ?? node.title).trim(),
    emoji: (patch.emoji ?? node.emoji ?? '').trim() || null,
    archived: patch.archived ?? node.archived,
  })
  await storeNode(acc, tableToNode(acc.id, acc.userId, t, node))
}

// ---- columns ----

/** Column kinds that can be created here: type and subtype as the server stores them. */
export const COLUMN_KINDS = [
  { kind: 'text-line', type: 'text', subtype: 'line', label: '單行文字' },
  { kind: 'text-long', type: 'text', subtype: 'long', label: '長文字' },
  { kind: 'text-link', type: 'text', subtype: 'link', label: '連結' },
  { kind: 'number', type: 'number', subtype: '', label: '數字' },
  { kind: 'number-stars', type: 'number', subtype: 'stars', label: '星等' },
  { kind: 'number-progress', type: 'number', subtype: 'progress', label: '進度' },
  { kind: 'selection', type: 'selection', subtype: '', label: '單選' },
  { kind: 'selection-multi', type: 'selection', subtype: 'multi', label: '多選' },
  { kind: 'selection-check', type: 'selection', subtype: 'check', label: '勾選' },
  { kind: 'datetime-date', type: 'datetime', subtype: 'date', label: '日期' },
  { kind: 'datetime-time', type: 'datetime', subtype: 'time', label: '時間' },
  { kind: 'datetime', type: 'datetime', subtype: '', label: '日期與時間' },
] as const
export type CreatableKind = typeof COLUMN_KINDS[number]['kind']

/** Settings edited in the column dialog. Only the fields of the column's kind are used. */
export interface ColumnDraft {
  title: string
  description: string
  mandatory: boolean
  textDefault?: string
  textMaxLength?: number | null
  textUnique?: boolean
  numberDefault?: number | null
  numberMin?: number | null
  numberMax?: number | null
  numberDecimals?: number | null
  numberPrefix?: string
  numberSuffix?: string
  selectionOptions?: SelectionOption[]
  /** single: an option id; multi: option ids; check: checked */
  selectionDefault?: number | number[] | boolean | null
  /** datetime: default to today / now */
  datetimeNow?: boolean
  /** column width in px; null = automatic; undefined = unchanged */
  width?: number | null
}

export const WIDTH_MIN = 50
export const WIDTH_MAX = 1000

/** The width saved for a column on the server, if any. */
export function savedWidth(c: Pick<Column, 'customSettings'>): number | null {
  const s = c.customSettings
  const w = s && !Array.isArray(s) ? Number(s.width) : NaN
  return Number.isFinite(w) && w >= WIDTH_MIN && w <= WIDTH_MAX ? w : null
}

/** Whether OCS (API v2) can be used for this account: same origin, or CORS confirmed. */
export const ocsUsable = (acc: Account) => acc.authType === 'session' || acc.ocsAvailable === true

/** Link providers enabled by default in the Tables web interface. */
const LINK_PROVIDERS = 'url,files,contacts'

function kindFields(type: string, subtype: string, d: ColumnDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (type === 'text' && subtype !== 'link') {
    out.textDefault = d.textDefault ?? ''
    if (subtype !== 'rich') out.textMaxLength = d.textMaxLength ?? null
    if (subtype === 'line') out.textUnique = !!d.textUnique
  } else if (type === 'number') {
    out.numberDefault = d.numberDefault ?? null
    if (subtype === '') {
      Object.assign(out, {
        numberMin: d.numberMin ?? null, numberMax: d.numberMax ?? null, numberDecimals: d.numberDecimals ?? null,
        numberPrefix: d.numberPrefix ?? '', numberSuffix: d.numberSuffix ?? '',
      })
    }
  } else if (type === 'selection') {
    const def = d.selectionDefault
    // the formats of the Tables web interface: an id as a string, a JSON list, a JSON boolean
    out.selectionDefault = subtype === 'check' ? JSON.stringify(!!def)
      : subtype === 'multi' ? JSON.stringify(Array.isArray(def) ? def : [])
      : typeof def === 'number' ? String(def) : ''
    if (subtype !== 'check') out.selectionOptions = JSON.stringify(d.selectionOptions ?? [])
  } else if (type === 'datetime') {
    out.datetimeDefault = d.datetimeNow ? (subtype === 'date' ? 'today' : 'now') : ''
  }
  return out
}

/**
 * The body of a column update: every field of the column as the server has it. v1
 * updateColumn sets description, defaults, limits, link providers, user/group options
 * and customSettings (width, relation target) from the request even when they are
 * missing, which would clear them.
 */
export function fullColumnBody(c: Record<string, unknown>): Record<string, unknown> {
  const pick = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, c[k] ?? null]))
  const body: Record<string, unknown> = {
    ...pick('title', 'technicalName', 'subtype', 'mandatory', 'description',
      'numberPrefix', 'numberSuffix', 'numberDefault', 'numberMin', 'numberMax', 'numberDecimals',
      'textDefault', 'textAllowedPattern', 'textMaxLength', 'textUnique', 'datetimeDefault',
      'usergroupMultipleItems', 'usergroupSelectUsers', 'usergroupSelectGroups', 'usergroupSelectTeams'),
    usergroupShowUserStatus: c.showUserStatus ?? null, // named differently in the answer
    customSettings: c.customSettings && typeof c.customSettings === 'object' && !Array.isArray(c.customSettings) ? c.customSettings : {},
  }
  if (Array.isArray(c.usergroupDefault)) body.usergroupDefault = JSON.stringify(c.usergroupDefault)
  if (c.type === 'selection') {
    if (c.subtype !== 'check') body.selectionOptions = JSON.stringify(c.selectionOptions ?? [])
    body.selectionDefault = c.selectionDefault ?? ''
  }
  return body
}

/**
 * Refresh the cached column lists of a table and of its cached views, and drop cells of
 * deleted columns from the cached rows. Rows themselves need no download: the server
 * does not fill existing rows when a column is added.
 */
async function refreshColumns(acc: Account, node: NodeMeta, removedColumnId?: number) {
  const api = clientFor(acc)
  const views = (await getNodes(acc.id)).filter((n) => n.type === 'view' && n.tableId === node.tableId && n.lastSyncedAt)
  const tableColumns = await api.tableColumns(node.tableId)
  const viewColumns = await Promise.all(views.map((v) => api.viewColumns(v.id).then((cols) => ({ key: v.key, cols })).catch(() => null)))
  await withSyncLock(acc.id, true, () => tx(['columns', 'rows'], 'readwrite', async (t) => {
    t.objectStore('columns').put({ key: node.key, columns: tableColumns } satisfies NodeColumns)
    for (const v of viewColumns) if (v) t.objectStore('columns').put({ key: v.key, columns: v.cols } satisfies NodeColumns)
    if (removedColumnId !== undefined) {
      const store = t.objectStore('rows')
      const rows = await reqP(store.index('table').getAll([acc.id, node.tableId]) as IDBRequest<StoredRow[]>)
      for (const r of rows) {
        if (removedColumnId in r.cells) { delete r.cells[removedColumnId]; store.put(r) }
      }
    }
  }))
  emit({ type: 'rows', acc: acc.id, tableId: node.tableId })
}

async function beforeColumns(acc: Account, node: NodeMeta) {
  if (!canManage(node)) throw new Error('no manage permission')
  await before(acc)
}

export async function createColumn(acc: Account, node: NodeMeta, kind: CreatableKind, d: ColumnDraft): Promise<Column> {
  await beforeColumns(acc, node)
  const k = COLUMN_KINDS.find((x) => x.kind === kind)!
  const body: Record<string, unknown> = {
    type: k.type, subtype: k.subtype, title: d.title.trim(), description: d.description, mandatory: d.mandatory,
    customSettings: d.width ? { width: Math.round(Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, d.width))) } : {},
    ...kindFields(k.type, k.subtype, d),
  }
  if (kind === 'text-link') body.textAllowedPattern = LINK_PROVIDERS
  const c = await clientFor(acc).createColumn(node.tableId, body)
  await refreshColumns(acc, node)
  return c
}

/** Fetch the column, apply `change` to its complete update body, send it back. */
async function patchColumn(acc: Account, node: NodeMeta, columnId: number,
  change: (body: Record<string, unknown>, current: Record<string, unknown>) => Record<string, unknown>): Promise<Column> {
  await beforeColumns(acc, node)
  const api = clientFor(acc)
  const current = await api.getColumn(columnId) as unknown as Record<string, unknown>
  const c = await api.updateColumn(columnId, change(fullColumnBody(current), current))
  await refreshColumns(acc, node)
  return c
}

function withWidth(body: Record<string, unknown>, width: number | null): Record<string, unknown> {
  // null clears the width, as emptying the width field in the web interface does
  const w = width === null ? null : Math.round(Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, width)))
  return { ...body, customSettings: { ...(body.customSettings as object), width: w } }
}

/** Update a column: its current state is fetched first, so fields this app does not edit are kept. */
export function updateColumn(acc: Account, node: NodeMeta, columnId: number, d: ColumnDraft): Promise<Column> {
  return patchColumn(acc, node, columnId, (body, current) => {
    const type = String(current.type), subtype = String(current.subtype ?? '')
    const editable = ['text', 'number', 'selection', 'datetime'].includes(type)
    const out = {
      ...body,
      title: d.title.trim(), description: d.description, mandatory: d.mandatory,
      // type-specific settings of user/group and relation columns are left as they are
      ...(editable ? kindFields(type, subtype, d) : {}),
    }
    return d.width === undefined ? out : withWidth(out, d.width)
  })
}

/** Save a column width (null = automatic), keeping everything else. */
export function setColumnWidth(acc: Account, node: NodeMeta, columnId: number, width: number | null): Promise<Column> {
  return patchColumn(acc, node, columnId, (body) => withWidth(body, width))
}

/** Description and column order (API v2; see ocsUsable). */
export async function updateTableV2(acc: Account, node: NodeMeta, patch: { description?: string; columnOrder?: number[] }): Promise<void> {
  if (!canManage(node)) throw new Error('no manage permission')
  await before(acc)
  const t = await clientFor(acc).updateTableV2(node.id, {
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.columnOrder ? { columnSettings: patch.columnOrder.map((columnId, order) => ({ columnId, order })) } : {}),
  })
  await storeNode(acc, tableToNode(acc.id, acc.userId, t, node))
}

export async function deleteColumn(acc: Account, node: NodeMeta, columnId: number): Promise<void> {
  await beforeColumns(acc, node)
  await clientFor(acc).deleteColumn(columnId)
  await refreshColumns(acc, node, columnId)
}

/** How many cached rows of the table have a value in a column, or use one of the given options. */
export async function countUses(acc: string, tableId: number, columnId: number, optionIds?: number[]): Promise<number> {
  const rows = await tx('rows', 'readonly', (t) => reqP(t.objectStore('rows').index('table').getAll([acc, tableId]) as IDBRequest<StoredRow[]>))
  let n = 0
  for (const r of rows) {
    const v = r.cells[columnId]
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue
    if (!optionIds) { n++; continue }
    const ids = (Array.isArray(v) ? v : [v]).map((x) => Number(x))
    if (ids.some((id) => optionIds.includes(id))) n++
  }
  return n
}

// ---- views ----
// Views are defined here (columns, per-column flags, filter, sort); their rows stay read-only
// in this app. A view's layout (tiles, gallery) and card settings are never sent, so the
// server keeps them.

/** Whether the user may change a view: owner, or shared with manage. */
export const canManageView = (node: NodeMeta) => node.type === 'view' && (!node.permissions || node.permissions.manage)

export interface ViewColumnSetting { columnId: number; readonly: boolean; mandatory: boolean }

export interface ViewDraft {
  title: string
  emoji: string
  description: string
  /** shown columns in order, with their view-specific flags */
  columns: ViewColumnSetting[]
  filter: FilterRule[][]
  sort: SortRule[]
}

/**
 * The view's settings as v1 updateView takes them. columnSettings is always complete:
 * sending only `columns` would make the server rebuild the settings without the flags.
 */
function viewData(d: ViewDraft): Record<string, unknown> {
  return {
    title: d.title.trim(),
    emoji: d.emoji.trim(),
    description: d.description,
    columnSettings: d.columns.map((c, order) => ({ columnId: c.columnId, order, readonly: c.readonly, mandatory: c.mandatory })),
    filter: d.filter.filter((g) => g.length),
    sort: d.sort,
  }
}

async function afterViewChange(acc: Account, key: string) {
  // the server decides which rows belong to a view: download it again
  await syncAccount(acc.id, { nav: true, pull: [key], wait: true }).catch(() => {})
}

/**
 * Create a view of a table. A new view has no columns (and shows no rows) until they are
 * set, so the settings follow at once. If that second step fails, the view exists: the
 * error says so and carries its key, and the caller can retry as an update.
 */
export async function createView(acc: Account, table: NodeMeta, d: ViewDraft): Promise<string> {
  if (!canManage(table)) throw new Error('no manage permission')
  await before(acc)
  const api = clientFor(acc)
  const v = await api.createView(table.tableId, d.title.trim(), d.emoji.trim() || null)
  const key = nodeKey(acc.id, 'view', v.id)
  await storeNode(acc, viewToNode(acc.id, acc.userId, v))
  try {
    await storeNode(acc, viewToNode(acc.id, acc.userId, await api.updateView(v.id, viewData(d))))
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { createdKey: key })
  }
  await afterViewChange(acc, key)
  return key
}

export async function updateView(acc: Account, view: NodeMeta, d: ViewDraft): Promise<void> {
  if (!canManageView(view)) throw new Error('no manage permission')
  await before(acc)
  const v = await clientFor(acc).updateView(view.id, viewData(d))
  await storeNode(acc, viewToNode(acc.id, acc.userId, v, view))
  await afterViewChange(acc, view.key)
}

/** Forget everything cached for some nodes of an account (and their per-node settings). */
async function dropNodes(acc: string, keys: string[], rowsOfTable?: number) {
  await tx(['nodes', 'columns', 'members', 'meta', 'rows'], 'readwrite', async (t) => {
    for (const key of keys) {
      for (const s of ['nodes', 'columns', 'members']) t.objectStore(s).delete(key)
      for (const k of [`freeze:${key}`, `q:${key}`, `entry:${key}`]) t.objectStore('meta').delete(k)
    }
    if (rowsOfTable !== undefined) {
      const store = t.objectStore('rows')
      const ks = await reqP(store.index('table').getAllKeys([acc, rowsOfTable]))
      for (const k of ks) store.delete(k)
    }
  })
}

/** Delete a table with its rows, columns and views, on the server and on this device. */
export async function deleteTable(acc: Account, table: NodeMeta): Promise<void> {
  if (!canManage(table)) throw new Error('no manage permission')
  await before(acc)
  await clientFor(acc).deleteTable(table.tableId)
  await withSyncLock(acc.id, true, async () => {
    const keys = (await getNodes(acc.id)).filter((n) => n.tableId === table.tableId).map((n) => n.key)
    await dropNodes(acc.id, keys, table.tableId)
  })
  emit({ type: 'nodes', acc: acc.id })
  emit({ type: 'rows', acc: acc.id, tableId: table.tableId })
}

/** Delete a view on the server and everything cached for it; the table's rows are not touched. */
export async function deleteView(acc: Account, view: NodeMeta): Promise<void> {
  if (!canManageView(view)) throw new Error('no manage permission')
  await before(acc)
  await clientFor(acc).deleteView(view.id)
  await withSyncLock(acc.id, true, async () => {
    await dropNodes(acc.id, [view.key])
    await gcTable(acc.id, view.tableId)
  })
  emit({ type: 'nodes', acc: acc.id })
  emit({ type: 'rows', acc: acc.id, tableId: view.tableId })
}

// ---- favorites (API v2 only; see ocsUsable) ----

export async function setFavorite(acc: Account, node: NodeMeta, on: boolean): Promise<void> {
  await before(acc)
  await clientFor(acc).setFavorite(node.type === 'table' ? 0 : 1, node.id, on)
  await storeNode(acc, { ...node, favorite: on })
}
