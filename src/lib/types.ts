// Shared domain types. Field names follow the Nextcloud Tables API v1 responses
// (see lib/ResponseDefinitions.php in nextcloud/tables).

export type AuthType = 'oauth' | 'apppassword' | 'session'

export interface Account {
  id: string // `${userId}@${normalizedServer}`
  server: string // base URL without trailing slash, e.g. https://cloud.example.com
  /** Nextcloud user id (uid): owner checks, @me filters */
  userId: string
  /**
   * Name for HTTP Basic auth. An app token only works with the login name it was created
   * with, which differs from the uid when logging in by e-mail or an LDAP attribute.
   * Defaults to userId.
   */
  loginName?: string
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
  /** epoch ms of the last OCS check */
  ocsCheckedAt?: number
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
  /** when and by whom the table or view itself (not its rows) was created and last changed */
  createdBy?: string
  createdAt?: string
  lastEditBy?: string
  lastEditAt?: string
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
  /** width in px (50–1000; null = automatic), set in the web interface or by dragging here */
  customSettings?: { width?: number | null; [k: string]: unknown } | unknown[] | null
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

/** Server state of a row (edits are sent to the server and the answer is cached). */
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

/** Row as shown by the UI (same as the cached server state; edits are not queued). */
export type ViewRow = StoredRow

export interface ViewMembership {
  key: string // view node key
  rowIds: number[]
}

export interface LocalQuery {
  /** ad-hoc filter groups; groups are OR-ed, rules inside a group AND-ed */
  filter: FilterRule[][]
  sort: SortRule[]
  search: string
  /** apply the view's own filter/sort as baseline */
  useViewDefaults: boolean
}
