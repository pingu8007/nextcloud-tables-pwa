// Pure request handler shared by the Node mock server (tests) and the in-browser demo.
export function createState() {
  const opts = [{ id: 1, label: '待辦' }, { id: 2, label: '進行中' }, { id: 3, label: '完成' }]
  const base = { tableId: 1, createdBy: 'alice', createdAt: '2024-01-01 00:00:00', lastEditBy: 'alice', lastEditAt: '2024-01-01 00:00:00', description: '', mandatory: false, numberDefault: null, numberMin: null, numberMax: null, numberDecimals: 0, numberPrefix: '', numberSuffix: '', textDefault: '', textAllowedPattern: '', textMaxLength: -1, selectionOptions: null, selectionDefault: null, datetimeDefault: '', usergroupDefault: [], usergroupMultipleItems: null }
  const columns = [
    { ...base, id: 1, title: '任務', type: 'text', subtype: 'line', mandatory: true },
    { ...base, id: 2, title: '狀態', type: 'selection', subtype: '', selectionOptions: opts },
    { ...base, id: 3, title: '優先度', type: 'number', subtype: 'stars' },
    { ...base, id: 4, title: '到期日', type: 'datetime', subtype: 'date' },
    { ...base, id: 5, title: '完成', type: 'selection', subtype: 'check' },
    { ...base, id: 6, title: '進度', type: 'number', subtype: 'progress' },
    { ...base, id: 7, title: '備註', type: 'text', subtype: 'long' },
  ]
  const rows = []
  const words = ['整理', '撰寫', '審查', '部署', '測試', '設計', '修正', '更新']
  const objs = ['報表', '文件', 'API', '首頁', '資料庫', '備份', '權限', '通知']
  for (let i = 1; i <= 1200; i++) {
    rows.push({
      id: i, tableId: 1, createdBy: 'alice', createdAt: '2024-01-01 00:00:00', lastEditBy: 'alice', lastEditAt: '2024-01-01 00:00:00',
      data: [
        { columnId: 1, value: `${words[i % 8]}${objs[(i * 7) % 8]} #${i}` },
        { columnId: 2, value: (i % 3) + 1 },
        { columnId: 3, value: i % 6 },
        { columnId: 4, value: `2024-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}` },
        { columnId: 5, value: i % 3 === 2 ? 'true' : 'false' },
        { columnId: 6, value: (i * 13) % 101 },
        { columnId: 7, value: i % 5 === 0 ? `第 ${i} 項的補充說明` : '' },
      ],
    })
  }
  return {
    users: { alice: 'app-pass-1', 'alice@example.com': 'app-pass-1' }, // login names; both are uid alice
    tokens: {}, // oauth access tokens → user
    codes: {},
    refresh: {},
    tables: [{ id: 1, title: '專案任務', emoji: '📋', ownership: 'alice', ownerDisplayName: 'Alice', description: '', archived: false, favorite: false, isShared: false, onSharePermissions: null, rowsCount: 1200, columnOrder: [] }],
    columns,
    views: [{ id: 5, title: '進行中', emoji: '🚧', tableId: 1, ownership: 'alice', ownerDisplayName: 'Alice', description: '', columns: [1, 2, 3, 4], columnSettings: [{ columnId: 1, order: 0, readonly: false, mandatory: false }, { columnId: 2, order: 1, readonly: false, mandatory: false }, { columnId: 3, order: 2, readonly: false, mandatory: false }, { columnId: 4, order: 3, readonly: false, mandatory: false }], sort: [{ columnId: 3, mode: 'DESC' }], filter: [[{ columnId: 2, operator: 'is-equal', value: '@selection-id-2' }]], isShared: false, onSharePermissions: null, rowsCount: 0 }],
    rows,
    nextRowId: 5000,
    nextTableId: 100,
    nextColumnId: 100,
    shares: [{ id: 1, nodeType: 'table', nodeId: 1, sender: 'alice', receiver: 'bob', receiverDisplayName: 'Bob', receiverType: 'user', permissionRead: true, permissionCreate: true, permissionUpdate: true, permissionDelete: false, permissionManage: false, createdAt: '2026-01-02 03:04:05', lastEditAt: '2026-01-02 03:04:05' }],
    nextShareId: 10,
    log: [],
    clock: 0,
  }
}

/** A column from a create or update request (v1). `update`: keep title/subtype/mandatory when missing. */
function columnFrom(base, j, update = false) {
  const keep = (k, d) => (j[k] ?? (update ? base[k] : d))
  const parse = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v } catch { return v } }
  const c = {
    ...base,
    title: keep('title', ''), subtype: keep('subtype', ''), mandatory: keep('mandatory', false),
    // set from the request even when missing, as ColumnService::update does
    description: j.description ?? null,
    numberDefault: j.numberDefault ?? null, numberMin: j.numberMin ?? null, numberMax: j.numberMax ?? null,
    numberDecimals: j.numberDecimals ?? null, numberPrefix: j.numberPrefix ?? null, numberSuffix: j.numberSuffix ?? null,
    textDefault: j.textDefault ?? null, textAllowedPattern: j.textAllowedPattern ?? null, textMaxLength: j.textMaxLength ?? null,
    textUnique: j.textUnique ?? null, datetimeDefault: j.datetimeDefault ?? null,
    customSettings: j.customSettings ?? [],
  }
  if (j.selectionOptions != null || j.selectionDefault != null) {
    c.selectionOptions = j.selectionOptions != null ? parse(j.selectionOptions) : null
    c.selectionDefault = j.selectionDefault ?? null
  } else if (!update) { c.selectionOptions = null; c.selectionDefault = null }
  return c
}

const now = (s) => `2024-03-01 00:00:${String(++s.clock % 60).padStart(2, '0')}`


/**
 * Handle one request. Returns { status, data, headers, location }.
 * req: { method, url (path + query), headers (lowercase keys), body (string) }
 */
export function handle(state, req, { cors = false, redirectUri = '' } = {}) {
  const v1 = '/index.php/apps/tables/api/1'
  const url = new URL(req.url, 'http://x')
  const origin = req.headers.origin
  const p = url.pathname
  const body = req.body ?? ''
  state.log.push(`${req.method} ${p}`)
  const send = (status, data, headers = {}) => ({ status, data, headers })
  const corsV1 = origin ? { 'Access-Control-Allow-Origin': origin } : {}
  const corsProxy = cors && origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, OCS-APIRequest', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' } : {}

  // ---- test control ----
  if (p === '/__ctl/edit') {
    const { rowId, columnId, value } = JSON.parse(body)
    const r = state.rows.find((x) => x.id === rowId)
    const cell = r.data.find((d) => d.columnId === columnId)
    if (cell) cell.value = value; else r.data.push({ columnId, value })
    r.lastEditAt = now(state); r.lastEditBy = 'bob'
    return send(200, r)
  }
  if (p === '/__ctl/row') return send(200, state.rows.find((x) => x.id === Number(url.searchParams.get('id'))) ?? null)

  // ---- OAuth ----
  if (p === '/index.php/apps/oauth2/authorize') {
    const code = 'code-' + Math.random().toString(36).slice(2)
    state.codes[code] = 'alice'
    return { status: 303, data: undefined, headers: { Location: `${redirectUri}?code=${code}&state=${url.searchParams.get('state')}` } }
  }
  if (p === '/index.php/apps/oauth2/api/v1/token') {
    if (req.method === 'OPTIONS') return send(204, undefined, corsProxy)
    const f = new URLSearchParams(body)
    let user
    if (f.get('grant_type') === 'authorization_code') { user = state.codes[f.get('code')]; delete state.codes[f.get('code')] }
    else { user = state.refresh[f.get('refresh_token')]; delete state.refresh[f.get('refresh_token')] }
    if (!user) return send(400, { error: 'invalid_request' }, corsProxy)
    const at = 'at-' + Math.random().toString(36).slice(2), rt = 'rt-' + Math.random().toString(36).slice(2)
    state.tokens[at] = user; state.refresh[rt] = user
    return send(200, { access_token: at, token_type: 'Bearer', expires_in: 3600, refresh_token: rt, user_id: user }, corsProxy)
  }

  // ---- OCS (Tables API v2) ----
  if (p.startsWith('/ocs/')) {
    if (req.method === 'OPTIONS') return send(cors ? 204 : 405, undefined, corsProxy)
    if (!cors) return send(404, { message: 'no' })
    const fm = p.match(/^\/ocs\/v2\.php\/apps\/tables\/api\/2\/favorites\/([01])\/(\d+)$/)
    if (fm && (req.method === 'POST' || req.method === 'DELETE')) {
      const n = (fm[1] === '0' ? state.tables : state.views).find((x) => x.id === Number(fm[2]))
      if (!n) return send(404, { ocs: { meta: { status: 'failure' }, data: { message: 'not found' } } }, corsProxy)
      n.favorite = req.method === 'POST'
      return send(200, { ocs: { meta: { status: 'ok' }, data: [] } }, corsProxy)
    }
    const tm = p.match(/^\/ocs\/v2\.php\/apps\/tables\/api\/2\/tables\/(\d+)$/)
    if (req.method === 'PUT' && tm) {
      const t = state.tables.find((x) => x.id === Number(tm[1]))
      if (!t) return send(404, { ocs: { meta: { status: 'failure' }, data: { message: 'not found' } } }, corsProxy)
      const j = body ? JSON.parse(body) : {}
      // v2: fields left out are kept
      if (j.description != null) t.description = j.description
      if (j.columnSettings) t.columnOrder = j.columnSettings.map(({ columnId, order }) => ({ columnId, order }))
      return send(200, { ocs: { meta: { status: 'ok' }, data: t } }, corsProxy)
    }
    return send(200, { ocs: { meta: { status: 'ok' }, data: { tables: state.tables.map((t) => ({ ...t, views: state.views.filter((v) => v.tableId === t.id) })), views: [] } } }, corsProxy)
  }

  if (!p.startsWith(v1)) return send(404, { message: 'not found' })
  if (req.method === 'OPTIONS') {
    return send(200, undefined, { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'PUT, POST, GET, DELETE, PATCH', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept', 'Access-Control-Max-Age': '1728000' })
  }
  // CORSMiddleware: Basic auth required
  const auth = req.headers.authorization ?? ''
  const [u, pw] = auth.startsWith('Basic ') ? new TextDecoder().decode(Uint8Array.from(atob(auth.slice(6)), (c) => c.charCodeAt(0))).split(':') : []
  const ok = u && (state.users[u] === pw || state.tokens[pw] === u)
  if (!ok) return send(401, { message: 'CORS requires basic auth' }, corsV1)

  const path = p.slice(v1.length)
  const json = body ? JSON.parse(body) : {}
  const page = (list) => {
    const limit = Number(url.searchParams.get('limit') ?? 1e9), offset = Number(url.searchParams.get('offset') ?? 0)
    return list.slice(offset, offset + limit)
  }
  // groups are OR-ed, rules AND-ed; only selection equality is evaluated, other rules match.
  // A view without columns has no rows, as on the server.
  const ruleMatches = (r, f) => {
    if (!String(f.value).startsWith('@selection-id-')) return true
    return r.data.find((d) => d.columnId === f.columnId)?.value === Number(String(f.value).slice(14))
  }
  const viewRows = (v) => !v.columns.length ? [] : state.rows
    .filter((r) => r.tableId === v.tableId && (!v.filter?.length || v.filter.some((g) => g.every((f) => ruleMatches(r, f)))))
    .map((r) => ({ ...r, data: r.data.filter((d) => v.columns.includes(d.columnId)) }))
  const setData = (r, data) => {
    for (const [k, val] of Object.entries(data)) {
      const cell = r.data.find((d) => d.columnId === Number(k))
      if (cell) cell.value = val; else r.data.push({ columnId: Number(k), value: val })
    }
    r.lastEditAt = now(state); r.lastEditBy = u
  }
  let m
  if (req.method === 'GET' && path === '/tables') return send(200, state.tables.map((t) => ({ ...t, views: state.views.filter((v) => v.tableId === t.id) })), corsV1)
  if (req.method === 'GET' && (m = path.match(/^\/tables\/(\d+)\/columns$/))) return send(200, state.columns.filter((c) => c.tableId === Number(m[1])), corsV1)
  if (req.method === 'GET' && (m = path.match(/^\/views\/(\d+)\/columns$/))) {
    const v = state.views.find((x) => x.id === Number(m[1]))
    return send(200, state.columns.filter((c) => v.columns.includes(c.id)), corsV1)
  }
  if (req.method === 'GET' && (m = path.match(/^\/views\/(\d+)$/))) return send(200, state.views.find((x) => x.id === Number(m[1])), corsV1)
  if (req.method === 'GET' && (m = path.match(/^\/tables\/(\d+)\/rows$/))) return send(200, page(state.rows.filter((r) => r.tableId === Number(m[1]))), corsV1)
  if (req.method === 'GET' && (m = path.match(/^\/views\/(\d+)\/rows$/))) return send(200, page(viewRows(state.views.find((x) => x.id === Number(m[1])))), corsV1)
  if (req.method === 'POST' && (m = path.match(/^\/(tables|views)\/(\d+)\/rows$/))) {
    const t = now(state)
    const tableId = m[1] === 'tables' ? Number(m[2]) : state.views.find((v) => v.id === Number(m[2]))?.tableId ?? 1
    const r = { id: state.nextRowId++, tableId, createdBy: u, createdAt: t, lastEditBy: u, lastEditAt: t, data: [] }
    setData(r, json.data)
    state.rows.push(r)
    return send(200, r, corsV1)
  }
  if ((m = path.match(/^\/rows\/(\d+)$/))) {
    const r = state.rows.find((x) => x.id === Number(m[1]))
    if (!r) return send(404, { message: 'Row not found' }, corsV1)
    if (req.method === 'GET') return send(200, r, corsV1)
    if (req.method === 'PUT') { setData(r, json.data); return send(200, r, corsV1) }
    if (req.method === 'DELETE') { state.rows = state.rows.filter((x) => x !== r); return send(200, r, corsV1) }
  }
  // ---- structure ----
  if (req.method === 'POST' && (m = path.match(/^\/tables\/(\d+)\/views$/))) {
    if (!json.title) return send(400, { message: 'title is required' }, corsV1)
    const v = { id: state.nextTableId++, title: json.title, emoji: json.emoji ?? null, tableId: Number(m[1]), ownership: u, ownerDisplayName: u,
      description: '', columns: [], columnSettings: [], sort: [], filter: [], isShared: false, onSharePermissions: null, rowsCount: 0, layout: 'table' }
    state.views.push(v)
    return send(200, v, corsV1)
  }
  if ((m = path.match(/^\/views\/(\d+)$/)) && (req.method === 'PUT' || req.method === 'DELETE')) {
    const v = state.views.find((x) => x.id === Number(m[1]))
    if (!v) return send(404, { message: 'View not found' }, corsV1)
    if (req.method === 'DELETE') { state.views = state.views.filter((x) => x !== v); return send(200, v, corsV1) }
    const d = json.data ?? {}
    // like Tables v1: only the keys sent change; empty title/emoji are ignored
    if (d.title) v.title = d.title
    if (d.emoji) v.emoji = d.emoji
    if (d.description !== undefined) v.description = d.description
    if (d.columns && !d.columnSettings) d.columnSettings = d.columns.map((columnId, order) => ({ columnId, order })) // the old format drops the flags
    if (d.columnSettings) {
      v.columnSettings = d.columnSettings.map((s) => ({ columnId: s.columnId, order: s.order, readonly: !!s.readonly, mandatory: !!s.mandatory }))
      v.columns = [...v.columnSettings].sort((a, b) => a.order - b.order).map((s) => s.columnId)
    }
    if (d.filter) v.filter = d.filter
    if (d.sort) v.sort = d.sort
    v.rowsCount = viewRows(v).length
    return send(200, v, corsV1)
  }
  if (req.method === 'POST' && path === '/tables') {
    if (!json.title) return send(400, { message: 'title is required' }, corsV1)
    const t = { id: state.nextTableId++, title: json.title, emoji: json.emoji ?? null, ownership: u, ownerDisplayName: u, description: '', archived: false, favorite: false, isShared: false, onSharePermissions: null, rowsCount: 0, columnOrder: [] }
    state.tables.push(t)
    if (json.template && json.template !== 'custom') {
      // stand-in for a server template: one column and one row
      const c = { ...state.columns[0], id: state.nextColumnId++, tableId: t.id, title: 'Task', mandatory: false }
      state.columns.push(c)
      const at = now(state)
      state.rows.push({ id: state.nextRowId++, tableId: t.id, createdBy: u, createdAt: at, lastEditBy: u, lastEditAt: at, data: [{ columnId: c.id, value: 'First task' }] })
      t.rowsCount = 1
    }
    return send(200, t, corsV1)
  }
  if ((m = path.match(/^\/tables\/(\d+)$/))) {
    const t = state.tables.find((x) => x.id === Number(m[1]))
    if (!t) return send(404, { message: 'Table not found' }, corsV1)
    if (req.method === 'GET') return send(200, t, corsV1)
    if (req.method === 'DELETE') {
      state.tables = state.tables.filter((x) => x !== t)
      state.columns = state.columns.filter((c) => c.tableId !== t.id)
      state.rows = state.rows.filter((r) => r.tableId !== t.id)
      state.views = state.views.filter((v) => v.tableId !== t.id)
      return send(200, t, corsV1)
    }
    if (req.method === 'PUT') {
      if (json.title !== undefined && json.title !== null) t.title = json.title
      if (json.emoji !== undefined && json.emoji !== null) t.emoji = json.emoji
      t.archived = json.archived ?? false // like Tables v1: a missing value unarchives
      const { rowsCount, ...rest } = t // v1 answers without the row count
      void rowsCount
      return send(200, rest, corsV1)
    }
  }
  if (req.method === 'POST' && (m = path.match(/^\/tables\/(\d+)\/columns$/))) {
    if (!json.title || !json.type) return send(400, { message: 'title and type are required' }, corsV1)
    const c = columnFrom({ id: state.nextColumnId++, tableId: Number(m[1]), type: json.type }, json)
    state.columns.push(c)
    return send(200, c, corsV1)
  }
  if ((m = path.match(/^\/columns\/(\d+)$/))) {
    const c = state.columns.find((x) => x.id === Number(m[1]))
    if (!c) return send(404, { message: 'Column not found' }, corsV1)
    if (req.method === 'GET') return send(200, c, corsV1)
    if (req.method === 'PUT') {
      // like Tables v1: most fields are set from the request even when missing
      Object.assign(c, columnFrom(c, json, true))
      return send(200, c, corsV1)
    }
    if (req.method === 'DELETE') {
      state.columns = state.columns.filter((x) => x !== c)
      for (const r of state.rows) r.data = r.data.filter((d) => d.columnId !== c.id)
      for (const v of state.views) v.columns = v.columns.filter((id) => id !== c.id)
      return send(200, c, corsV1)
    }
  }
  if (req.method === 'DELETE' && (m = path.match(/^\/views\/(\d+)\/rows\/(\d+)$/))) {
    const r = state.rows.find((x) => x.id === Number(m[2]))
    if (!r) return send(404, { message: 'Row not found' }, corsV1)
    state.rows = state.rows.filter((x) => x !== r)
    return send(200, r, corsV1)
  }
  // shares (like Tables v1: listing needs manage; the mock user owns everything)
  if (req.method === 'GET' && (m = path.match(/^\/(table|view)s\/(\d+)\/shares$/))) {
    return send(200, state.shares.filter((x) => x.nodeType === m[1] && x.nodeId === Number(m[2])), corsV1)
  }
  if (req.method === 'POST' && path === '/shares') {
    if (!json.receiver || !json.receiverType) return send(400, { message: 'receiver required' }, corsV1)
    const sh = { id: state.nextShareId++, nodeType: json.nodeType, nodeId: Number(json.nodeId), sender: u, receiver: json.receiver,
      receiverDisplayName: json.receiver, receiverType: json.receiverType, permissionRead: !!json.permissionRead, permissionCreate: !!json.permissionCreate,
      permissionUpdate: !!json.permissionUpdate, permissionDelete: !!json.permissionDelete, permissionManage: !!json.permissionManage,
      createdAt: '2026-01-02 03:04:05', lastEditAt: '2026-01-02 03:04:05' }
    state.shares.push(sh)
    return send(200, sh, corsV1)
  }
  if ((m = path.match(/^\/shares\/(\d+)$/))) {
    const sh = state.shares.find((x) => x.id === Number(m[1]))
    if (!sh) return send(404, { message: 'Share not found' }, corsV1)
    if (req.method === 'PUT') {
      const key = 'permission' + json.permissionType[0].toUpperCase() + json.permissionType.slice(1)
      sh[key] = !!json.permissionValue
      return send(200, sh, corsV1)
    }
    if (req.method === 'DELETE') { state.shares = state.shares.filter((x) => x !== sh); return send(200, sh, corsV1) }
  }
  return send(404, { message: 'no route ' + path }, corsV1)
}
