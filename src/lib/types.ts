// Shared domain types. Field names follow the Nextcloud Tables API v1 responses
// (see lib/ResponseDefinitions.php in nextcloud/tables).

export type AuthType = 'oauth' | 'apppassword' | 'session'

export interface Account {
  id: string // `${userId}@${normalizedServer}`
  server: string // base URL without trailing slash, e.g. https://cloud.example.com
  userId: string
  displayName: string
  authType: AuthType
  /** app password, or OAuth access token; empty for 'session' (Nextcloud app build) */
  secret: string
  /** OAuth only */
  refreshToken?: string
  /** OAuth only, epoch ms */
  expiresAt?: number
  clientId?: string
  clientSecret?: string
  /** last auth problem, shown in UI until resolved */
  authError?: string
  /** whether the server answered OCS (Tables API v2) cross-origin */
  ocsAvailable?: boolean
  createdAt: number
}

export interface Permissions {
  read: boolean
  create: boolean
  update: boolean
  delete: boolean
  manage: boolean
}

export type NodeType = 'table' | 'view'

export interface FilterRule {
  columnId: number
  operator: string
  value: string | number | { id: number; label: string }[]
}

export interface SortRule {
  columnId: number
  mode: 'ASC' | 'DESC'
}

export interface ColumnSetting {
  columnId: number
  order: number
  readonly: boolean
  mandatory: boolean
}

/** A table or a view as shown in the navigation. Stored per account. */
export interface NodeMeta {
  key: string // `${acc}|t|${id}` or `${acc}|v|${id}`
  acc: string
  type: NodeType
  id: number
  tableId: number
  title: string
  emoji: string | null
  description: string | null
  ownership: string
  ownerDisplayName: string | null
  isShared: boolean
  archived: boolean
  favorite: boolean
  /** null = owner (full permissions) */
  permissions: Permissions | null
  rowsCount: number
  /** views only */
  filter?: FilterRule[][]
  sort?: SortRule[]
  columnIds?: number[]
  columnSettings?: ColumnSetting[]
  /** tables only: default sort and column order */
  columnOrder?: { columnId: number; order: number }[]
  /** client side bookkeeping */
  offline: boolean // pinned for background sync
  lastSyncedAt?: number
  lastOpenedAt?: number
  syncError?: string
}

export interface SelectionOption {
  id: number
  label: string
  deleted?: boolean
}

export interface Column {
  id: number
  tableId: number
  title: string
  description: string | null
  type: string // text | number | selection | datetime | usergroup | relation
  subtype: string
  mandatory: boolean | null
  numberDefault: number | null
  numberMin: number | null
  numberMax: number | null
  numberDecimals: number | null
  numberPrefix: string
  numberSuffix: string
  textDefault: string | null
  textAllowedPattern: string | null
  textMaxLength: number | null
  selectionOptions: SelectionOption[] | null
  selectionDefault: string | null
  datetimeDefault: string | null
  usergroupMultipleItems: boolean | null
  viewColumnInformation?: ColumnSetting | null
}

/** Columns for one node (a view may expose a subset of the table columns). */
export interface NodeColumns {
  key: string // node key
  columns: Column[]
}

export interface UserGroupValue {
  id: string
  type: number // 0 user, 1 group, 2 team
  displayName?: string
}

export type CellValue =
  | string
  | number
  | boolean
  | null
  | number[]
  | UserGroupValue[]
  | unknown

/** Server state of a row. Local edits live in the outbox and are overlaid. */
export interface StoredRow {
  k: string // `${acc}|${tableId}|${rowId}`
  acc: string
  tableId: number
  id: number
  createdBy: string
  createdAt: string
  lastEditBy: string
  lastEditAt: string
  cells: Record<number, CellValue>
}

/** Row as seen by the UI: server state + pending local changes. */
export interface ViewRow extends StoredRow {
  pending?: 'create' | 'update' | 'delete' | 'conflict' | 'failed'
}

export interface ViewMembership {
  key: string // view node key
  rowIds: number[]
}

export type OpStatus = 'pending' | 'inflight' | 'conflict' | 'failed'

interface OpBase {
  seq?: number // autoIncrement key
  acc: string
  tableId: number
  /** row id, negative for rows created offline */
  rowId: number
  viewId?: number
  status: OpStatus
  error?: string
  createdAt: number
}

export interface CreateOp extends OpBase {
  kind: 'create'
  cells: Record<number, CellValue>
}

export interface UpdateOp extends OpBase {
  kind: 'update'
  cells: Record<number, CellValue>
  /** server values of the edited cells when the edit started */
  base: Record<number, CellValue>
  baseLastEditAt: string
  /** filled on conflict */
  server?: { cells: Record<number, CellValue>; lastEditAt: string; lastEditBy: string } | null
}

export interface DeleteOp extends OpBase {
  kind: 'delete'
}

export type Op = CreateOp | UpdateOp | DeleteOp

export interface LocalQuery {
  /** ad-hoc filter groups; groups are OR-ed, rules inside a group AND-ed */
  filter: FilterRule[][]
  sort: SortRule[]
  search: string
  /** apply the view's own filter/sort as baseline */
  useViewDefaults: boolean
}
