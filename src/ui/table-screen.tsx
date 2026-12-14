import { canManage, canManageView, savedWidth, setColumnWidth, WIDTH_MAX, WIDTH_MIN } from '../lib/structure'
import { ViewDialog, type ViewDialogMode } from './view-dialog'
import { ExportDialog } from './export-dialog'
import type { HeaderAction, HeaderActions } from './header-actions'
import { readOnlyReasons } from './read-only'
import { usePrefs } from './prefs'
import { errorText } from './table-dialogs'
import { TableSettingsDialog } from './table-dialogs'
import { ColumnDialog } from './column-dialog'
import { ColumnsDialog } from './columns-dialog'
import { StatsDialog } from './stats-dialog'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { getMeta, setMeta, tx, reqP } from '../lib/db'
import { emit } from '../lib/bus'
import { syncAccount } from '../lib/sync'
import type { Account, Column, LocalQuery, NodeMeta, ViewRow } from '../lib/types'
import type { WorkerResponse } from '../workers/protocol'
import { CellView, cellClass, columnWidth } from './cell'
import { cardFieldShown, display, kindOf } from '../lib/values'
import { textScale } from './text-scale'
import { Icon } from './icons'
import { queryClient } from './query-client'
import { QueryDialog } from './query-dialog'
import { RowEditor } from './row-editor'
import { useBus, type SyncState } from './store'
import { setCurrentNode } from './scheduler'

const ROW_H = 44
const CHUNK = 100
const SHRINK_MARGIN = 24 // px; smaller refits that would narrow a column are ignored
const MAX_CHUNKS = 8
/** blank rows after the last one, so floating buttons (ours, other libraries', extensions') don't cover it */
const TAIL_ROWS = 2
// card layout (keep in sync with .card-* in styles.css): fixed heights, so the list can be
// virtualized like the grid; a card's height follows how many of its fields have a value
const CARD_MAX_FIELDS = 8
const CARD_GAP = 8
const CARD_BASE = 20 + 2 + 24 // padding, border, title line
const CARD_FIELD = 22
const CARD_FIELDS_GAP = 6 // between the title and the fields
const cardHeight = (n: number) => CARD_BASE + (n > 0 ? CARD_FIELDS_GAP + Math.min(n, CARD_MAX_FIELDS) * CARD_FIELD : 0) + CARD_GAP
/** narrow screens open in the card layout until the user picks one for the table or view */
const prefersCards = () => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches
/** frozen columns may take at most this share of the grid width; the rest stays scrollable */
const MAX_FROZEN_SHARE = 0.65

export const emptyQuery = (): LocalQuery => ({ filter: [], sort: [], search: '', useViewDefaults: true })

type Result = Extract<WorkerResponse, { type: 'result' }>

function relTime(t?: number) {
  if (!t) return '尚未同步'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return '剛剛同步'
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前同步`
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前同步`
  return `${new Date(t).toLocaleDateString()} 同步`
}

export function TableScreen({ acc, node, sync, online, onActions }: {
  acc: Account; node: NodeMeta; sync?: SyncState; online: boolean
  /** publishes the header actions of this table or view (null when it closes) */
  onActions: (a: HeaderActions | null) => void
}) {
  const [query, setQuery] = useState<LocalQuery | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [gen, setGen] = useState(0)
  const prefs = usePrefs()
  const [dialog, setDialog] = useState<null | 'filter' | 'sort' | 'columns' | 'stats'>(null)
  // columns hidden on this device (meta hide:<key>)
  const [hidden, setHidden] = useState<number[]>([])
  // 'cards' or 'grid' (meta layout:<key>; unset follows the screen width)
  const [layout, setLayout] = useState<'cards' | 'grid'>(prefersCards() ? 'cards' : 'grid')
  /** card layout: number of fields with a value, per row in the current order */
  const [cardFields, setCardFields] = useState<Uint8Array | null>(null)
  // 'new', an existing row, or { copyOf } for a new row filled from an existing one
  const [editing, setEditing] = useState<ViewRow | 'new' | { copyOf: ViewRow } | null>(null)
  // table settings, or the dialog of one column (an id, or 'new')
  const [structure, setStructure] = useState<null | 'table' | { column: number | 'new' }>(null)
  const [viewDialog, setViewDialog] = useState<ViewDialogMode | null>(null)
  const [exporting, setExporting] = useState(false)
  const [searchText, setSearchText] = useState('')
  const chunks = useRef(new Map<number, ViewRow[]>())
  const loading = useRef(new Set<number>())
  const [, force] = useState(0)
  const gridRef = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 600, width: 800 })
  const [freeze, setFreeze] = useState(0)

  const ctx = { userId: acc.userId, displayName: acc.displayName }

  const [loadError, setLoadError] = useState('')
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>()
  const scheduleReload = () => {
    clearTimeout(reloadTimer.current)
    reloadTimer.current = setTimeout(async () => {
      const seq = applied.current
      const r = await queryClient.send({ type: 'reload' })
      if (r.type !== 'result' || r.key !== node.key) return
      // fetch the rows on screen before swapping, so they are never replaced by placeholders
      const fresh = new Map<number, ViewRow[]>()
      const { first, last } = visible.current
      for (let c = Math.floor(first / CHUNK); c <= Math.floor(Math.max(first, last - 1) / CHUNK) && c * CHUNK < r.count; c++) {
        const rr = await queryClient.send({ type: 'range', key: node.key, start: c * CHUNK, end: (c + 1) * CHUNK })
        if (rr.type !== 'range') return // superseded: a newer reload or query follows
        fresh.set(c, rr.rows)
      }
      // a search or filter was applied meanwhile, possibly on the old rows: start over
      if (seq !== applied.current) return scheduleReload()
      apply(r, fresh)
    }, 250)
  }

  // open node: restore saved query, mark opened, pull if never synced.
  // (The component is keyed by node, so this runs once per opened table/view.)
  useEffect(() => {
    let alive = true
    setCurrentNode(node.key)
    setResult(null)
    chunks.current.clear()
    gridRef.current?.scrollTo(0, 0)
    ;(async () => {
      const saved = (await getMeta<LocalQuery>(`q:${node.key}`)) ?? emptyQuery()
      if (!alive) return
      setQuery(saved)
      setSearchText(saved.search)
      setFreeze((await getMeta<number>(`freeze:${node.key}`)) ?? 0) // none until the user freezes some
      setHidden((await getMeta<number[]>(`hide:${node.key}`)) ?? [])
      const savedLayout = await getMeta<'cards' | 'grid'>(`layout:${node.key}`)
      if (savedLayout) setLayout(savedLayout)
      const font = getComputedStyle(document.body).fontFamily
      const r = await queryClient.send({ type: 'open', key: node.key, query: saved, ctx, font, textScale: textScale() })
      if (!alive) return
      if (r.type === 'result' && r.key === node.key) apply(r)
      else if (r.type === 'error' && r.message !== 'superseded' && r.message !== 'closed') setLoadError(r.message)
      await tx('nodes', 'readwrite', async (t) => {
        const cur = await reqP(t.objectStore('nodes').get(node.key) as IDBRequest<NodeMeta | undefined>)
        if (cur) { cur.lastOpenedAt = Date.now(); t.objectStore('nodes').put(cur) }
      })
      if (navigator.onLine && (!node.lastSyncedAt || Date.now() - node.lastSyncedAt > 60_000)) {
        // wait for a sync already running rather than skip this download
        syncAccount(acc.id, { pull: [node.key], wait: true }).catch(() => {})
      }
    })()
    return () => {
      alive = false
      // a reload scheduled for this table must not run after another one was opened
      clearTimeout(reloadTimer.current)
      setCurrentNode(null)
      queryClient.post({ type: 'close' })
    }
  }, [node.key])

  const applied = useRef(0)
  const apply = (r: Result, prefetched?: Map<number, ViewRow[]>) => {
    applied.current++
    chunks.current = prefetched ?? new Map()
    loading.current.clear()
    setResult(r)
    setGen((g) => g + 1)
  }

  // reload when rows of this table change (debounced). Changes to other tables, or to the
  // navigation list, do not reload the open table.
  useBus((e) => {
    if (e.type === 'rows' && e.acc === node.acc && e.tableId === node.tableId) scheduleReload()
  }, [node.key])
  // ...but this node's own settings (view sort/filter, column order) do
  const metaSig = JSON.stringify([node.sort, node.filter, node.columnSettings, node.columnOrder, node.columnIds])
  const firstSig = useRef(true)
  useEffect(() => {
    if (firstSig.current) { firstSig.current = false; return }
    scheduleReload()
  }, [metaSig])

  const updateQuery = async (q: LocalQuery) => {
    setQuery(q)
    setMeta(`q:${node.key}`, q)
    const r = await queryClient.send({ type: 'query', query: q })
    if (r.type === 'result' && r.key === node.key) {
      apply(r)
      gridRef.current?.scrollTo({ top: 0 })
    }
  }

  // debounce search typing
  useEffect(() => {
    if (!query || searchText === query.search) return
    const t = setTimeout(() => updateQuery({ ...query, search: searchText }), 200)
    return () => clearTimeout(t)
  }, [searchText])

  // viewport tracking
  useLayoutEffect(() => {
    const el = gridRef.current
    if (!el) return
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; setScroll({ top: el.scrollTop, height: el.clientHeight, width: el.clientWidth }) })
    }
    const ro = new ResizeObserver(onScroll)
    ro.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => { ro.disconnect(); el.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [result !== null, layout])

  const count = result?.count ?? 0
  const cards = prefs.cardLayout && layout === 'cards'
  // card offsets; until the field counts arrive every card takes the largest height
  const cardTops = useMemo(() => {
    if (!cards) return null
    const tops = new Float64Array(count + 1)
    for (let i = 0; i < count; i++) tops[i + 1] = tops[i] + cardHeight(cardFields && i < cardFields.length ? cardFields[i] : CARD_MAX_FIELDS)
    return tops
  }, [cards, count, cardFields])
  const cardIndexAt = (y: number) => { // last card starting at or above y
    let lo = 0, hi = count
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cardTops![mid] <= y) lo = mid; else hi = mid - 1 }
    return lo
  }
  const first = cards ? Math.max(0, cardIndexAt(scroll.top) - 4) : Math.max(0, Math.floor(scroll.top / ROW_H) - 8)
  const last = cards ? Math.min(count, cardIndexAt(scroll.top + scroll.height) + 5) : Math.min(count, Math.ceil((scroll.top + scroll.height) / ROW_H) + 8)
  const visible = useRef({ first, last })
  visible.current = { first, last }

  // fetch missing chunks for the visible range
  useEffect(() => {
    if (!result) return
    const myGen = gen
    for (let c = Math.floor(first / CHUNK); c <= Math.floor(Math.max(first, last - 1) / CHUNK); c++) {
      if (chunks.current.has(c) || loading.current.has(c)) continue
      loading.current.add(c)
      queryClient.send({ type: 'range', key: node.key, start: c * CHUNK, end: (c + 1) * CHUNK }).then((r) => {
        loading.current.delete(c)
        if (r.type !== 'range' || myGen !== genRef.current) return
        chunks.current.set(c, r.rows)
        // bound memory: drop chunks far from the viewport
        if (chunks.current.size > MAX_CHUNKS) {
          const center = Math.floor(first / CHUNK)
          const far = [...chunks.current.keys()].sort((a, b) => Math.abs(b - center) - Math.abs(a - center))[0]
          chunks.current.delete(far)
        }
        force((x) => x + 1)
      })
    }
  }, [first, last, gen])
  const genRef = useRef(gen)
  genRef.current = gen

  const columns = useMemo(() => {
    const all = result?.columns ?? []
    if (!prefs.hideColumns) return all
    const shown = all.filter((c) => !hidden.includes(c.id))
    return shown.length ? shown : all
  }, [result?.columns, hidden, prefs.hideColumns])
  const hiddenCount = (result?.columns.length ?? 0) - columns.length
  // Widths are refitted after every sync. To keep the grid still, a column grows when its
  // content needs it but shrinks only by a clear margin.
  // A width saved on the server (web interface, or dragged here) wins unless the device
  // prefers automatic widths; a column being dragged shows the dragged width.
  const shown = useRef(new Map<number, number>())
  const fitted = result?.widths
  const [dragged, setDragged] = useState<Record<number, number>>({})
  const widths = useMemo(() => columns.map((c) => {
    if (dragged[c.id] !== undefined) return dragged[c.id]
    const saved = prefs.forceAutoWidth ? null : savedWidth(c)
    if (saved !== null) return saved
    const next = fitted?.[c.id] ?? columnWidth(c)
    const prev = shown.current.get(c.id)
    const w = prev !== undefined && next < prev && prev - next < SHRINK_MARGIN ? prev : next
    shown.current.set(c.id, w)
    return w
  }), [columns, fitted, prefs.forceAutoWidth, dragged])
  // once the server has the dragged width, the override is no longer needed
  useEffect(() => {
    setDragged((d) => {
      const left = Object.fromEntries(Object.entries(d).filter(([id]) => savedWidth(columns.find((c) => c.id === Number(id)) ?? {}) !== d[Number(id)]))
      return Object.keys(left).length === Object.keys(d).length ? d : left
    })
  }, [columns])
  const canResize = prefs.dragResize && !prefs.forceAutoWidth && canManage(node) && online && !sync?.unreachable
  const [resizeError, setResizeError] = useState<string | null>(null)
  const startResize = (e: PointerEvent, c: Column, startW: number) => {
    e.preventDefault(); e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    let w = startW
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, startW + ev.clientX - x0)))
      setDragged((d) => ({ ...d, [c.id]: w }))
    }
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up)
      if (w === startW) return setDragged(({ [c.id]: _, ...rest }) => rest)
      setResizeError(null)
      setColumnWidth(acc, node, c.id, w).catch((err) => {
        setDragged(({ [c.id]: _, ...rest }) => rest)
        setResizeError(`欄寬未儲存：${errorText(err)}`)
      })
    }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const totalW = widths.reduce((a, b) => a + b, 0)
  // sticky offsets of the frozen columns; the requested count is reduced on narrow screens
  const { frozen, lefts } = useMemo(() => {
    const lefts: number[] = []
    let x = 0, n = 0
    for (let i = 0; i < Math.min(freeze, widths.length); i++) {
      if (i > 0 && x + widths[i] > scroll.width * MAX_FROZEN_SHARE) break
      lefts.push(x)
      x += widths[i]
      n++
    }
    return { frozen: n, lefts }
  }, [freeze, widths, scroll.width])
  const changeFreeze = (d: number) => {
    const n = Math.max(0, Math.min(columns.length, freeze + d))
    setFreeze(n)
    setMeta(`freeze:${node.key}`, n)
  }
  const cellStyle = (ci: number) => ci < frozen
    ? { width: `${widths[ci]}px`, left: `${lefts[ci]}px` }
    : { width: `${widths[ci]}px` }
  const frozenClass = (ci: number) =>
    (ci === 0 ? ' first' : '') + (ci < frozen ? ' frozen' : '') + (ci === frozen - 1 ? ' frozen-last' : '')

  // views are read-only (see read-only.ts)
  const perm = node.type === 'view' ? { create: false, update: false, delete: false } : node.permissions
  const canCreate = !perm || perm.create
  const canUpdate = !perm || perm.update
  const canDelete = !perm || perm.delete

  const activeSort = query && (query.sort.length ? query.sort : (query.useViewDefaults ? node.sort ?? [] : []))
  const toggleSort = (c: Column) => {
    if (!query) return
    const cur = activeSort?.[0]
    let sort: LocalQuery['sort']
    if (cur?.columnId !== c.id) sort = [{ columnId: c.id, mode: 'ASC' }]
    else if (cur.mode === 'ASC') sort = [{ columnId: c.id, mode: 'DESC' }]
    else sort = []
    updateQuery({ ...query, sort, useViewDefaults: sort.length ? query.useViewDefaults : false })
  }

  const togglePin = async () => {
    const offline = !node.offline
    await tx('nodes', 'readwrite', async (t) => {
      const cur = await reqP(t.objectStore('nodes').get(node.key) as IDBRequest<NodeMeta | undefined>)
      if (cur) { cur.offline = offline; t.objectStore('nodes').put(cur) }
    })
    // unpinning keeps the cached rows; "clear unpinned cache" in settings frees them
    if (offline) syncAccount(acc.id, { pull: [node.key], wait: true }).catch(() => {})
    emit({ type: 'nodes', acc: node.acc })
  }

  // card layout: which fields of each row have a value (from the worker, for the card heights)
  const fieldIds = columns.slice(1).map((c) => c.id).join(',')
  useEffect(() => {
    if (!cards || !result) return
    let alive = true
    queryClient.send({ type: 'cardFields', key: node.key, columnIds: columns.slice(1).map((c) => c.id) }).then((r) => {
      if (alive && r.type === 'cardFields' && r.key === node.key) setCardFields(r.counts)
    })
    return () => { alive = false }
  }, [cards, gen, fieldIds])
  const changeLayout = () => {
    const l = cards ? 'grid' : 'cards'
    setLayout(l)
    setMeta(`layout:${node.key}`, l)
  }

  const filterCount = query?.filter.reduce((n, g) => n + g.length, 0) ?? 0
  const rowAt = (i: number) => chunks.current.get(Math.floor(i / CHUNK))?.[i % CHUNK]

  const rows = []
  const [titleCol, ...fieldCols] = columns
  for (let i = first; i < last && cards; i++) {
    const r = rowAt(i)
    const shown = r ? fieldCols.filter((c) => cardFieldShown(c, r.cells[c.id])).slice(0, CARD_MAX_FIELDS) : []
    rows.push(
      <div key={r ? r.id : `p${i}`} class="card-slot" style={{ top: `${cardTops![i]}px`, height: `${cardTops![i + 1] - cardTops![i]}px` }}>
        <div class="card" role="listitem" tabIndex={0} onClick={() => r && setEditing(r)}
          onKeyDown={(e) => { if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setEditing(r) } }}>
          <div class={`card-title ${cellClass(titleCol)}`}>
            {r ? (cardFieldShown(titleCol, r.cells[titleCol.id]) ? <CellView c={titleCol} v={r.cells[titleCol.id]} /> : <span class="hint">（{titleCol.title}未填）</span>)
              : <span class="placeholder">…</span>}
          </div>
          {shown.length > 0 && (
            <dl class="card-fields">
              {shown.map((c) => <><dt title={c.title}>{c.title}</dt><dd><CellView c={c} v={r!.cells[c.id]} />{kindOf(c) === 'number-progress' && <span class="pct">{display(c, r!.cells[c.id])}</span>}</dd></>)}
            </dl>
          )}
        </div>
      </div>,
    )
  }
  for (let i = first; i < last && !cards; i++) {
    const r = rowAt(i)
    rows.push(
      <div key={r ? r.id : `p${i}`} class="grid-row"
        style={{ top: `${ROW_H + i * ROW_H}px`, width: `${totalW}px` }}
        onClick={() => r && setEditing(r)} role="row" aria-rowindex={i + 2}>
        {columns.map((c, ci) => (
          <div key={c.id} class={`cell ${cellClass(c)}${frozenClass(ci)}`} style={cellStyle(ci)} role="gridcell">
            {r ? <CellView c={c} v={r.cells[c.id]} /> : ci === 0 ? <span class="placeholder">…</span> : null}
          </div>
        ))}
      </div>,
    )
  }

  const noData = result && result.columns.length === 0
  const editedColumn = structure && typeof structure === 'object' && structure.column !== 'new'
    ? (result?.allColumns ?? []).find((c) => c.id === structure.column) : undefined

  // header actions: add, then pin, export, settings
  const connected = online && !sync?.unreachable
  const notConnected = !online ? '離線時無法使用' : '無法連線到伺服器'
  const addReason = !canCreate || node.type === 'view'
    ? (readOnlyReasons(node, true)[0] ?? '你沒有新增資料的權限')
    : !result || result.columns.length === 0 ? '這個表格還沒有欄位'
    : !connected ? notConnected : undefined
  const settings: HeaderAction | null = canManage(node)
    ? { icon: 'tune', label: '表格設定', run: () => setStructure('table'), disabledReason: connected ? undefined : notConnected }
    : canManageView(node)
      ? { icon: 'tune', label: '視圖設定', run: () => setViewDialog({ kind: 'edit', view: node }), disabledReason: connected ? undefined : notConnected }
      : null
  const actions: HeaderActions = {
    add: { icon: 'plus', label: '新增資料', run: () => setEditing('new'), disabledReason: addReason },
    optional: [
      { icon: 'pin', label: node.offline ? '取消離線可用' : '設為離線可用', run: togglePin, pressed: node.offline },
      { icon: 'download', label: '匯出 CSV', run: () => setExporting(true), disabledReason: !result || result.total === 0 ? '沒有可匯出的資料' : undefined },
      ...(settings ? [settings] : []),
    ],
  }
  actions.dataEdit = result?.lastEdit ?? null
  const actionsKey = JSON.stringify([addReason, node.offline, result?.total, settings?.label, settings?.disabledReason, result?.lastEdit])
  useEffect(() => { onActions(actions) }, [actionsKey])
  useEffect(() => () => onActions(null), [])

  return (
    <>
      <div class="toolbar">
        <div class="search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="搜尋…" value={searchText} onInput={(e) => setSearchText(e.currentTarget.value)} aria-label="搜尋" />
        </div>
        {prefs.cardLayout && <button class="btn" onClick={changeLayout} aria-label={cards ? '改用表格檢視' : '改用卡片檢視'} title={cards ? '改用表格檢視' : '改用卡片檢視'}>
          <Icon name={cards ? 'table' : 'cards'} size={18} /><span class="hide-sm">{cards ? '表格' : '卡片'}</span>
        </button>}
        {prefs.hideColumns && <button class="btn" onClick={() => setDialog('columns')} aria-label="顯示的欄位" title="顯示的欄位（只影響此裝置）">
          <Icon name="columns" size={18} /><span class="hide-sm">欄位</span>{hiddenCount > 0 && <span class="count">−{hiddenCount}</span>}
        </button>}
        <button class="btn" onClick={() => setDialog('filter')} aria-label="篩選">
          <Icon name="filter" size={18} /><span class="hide-sm">篩選</span>{filterCount > 0 && <span class="count">{filterCount}</span>}
        </button>
        <button class="btn" onClick={() => setDialog('sort')} aria-label="排序">
          <Icon name="sort" size={18} /><span class="hide-sm">排序</span>{(query?.sort.length ?? 0) > 0 && <span class="count">{query!.sort.length}</span>}
        </button>
        {prefs.stats && <button class="btn" onClick={() => setDialog('stats')} aria-label="統計" title="統計目前顯示的列" disabled={!result || !count}>
          <Icon name="sigma" size={18} /><span class="hide-sm">統計</span>
        </button>}
      </div>
      <div class="statusline" role="status">
        <span>{result ? `${count} / ${result.total} 列` : '載入中…'}</span>
        <span>{relTime(node.lastSyncedAt)}</span>
        {columns.length > 1 && !cards && (
          <span class="freeze" title="凍結（固定在左側）的欄數">
            <button class="step" onClick={() => changeFreeze(-1)} disabled={freeze <= 0} aria-label="減少凍結欄">−</button>
            凍結 {frozen} 欄{frozen < Math.min(freeze, columns.length) ? `（已依寬度自 ${freeze} 欄縮減）` : ''}
            <button class="step" onClick={() => changeFreeze(1)} disabled={freeze >= columns.length || frozen < freeze} aria-label="增加凍結欄">+</button>
          </span>
        )}
        {!online && <span class="warn">離線中</span>}
        {node.syncError && <span class="err">{node.syncError}</span>}
        {sync?.running && sync.progress && <span>同步中：{sync.progress}</span>}
        {sync?.error && !sync.running && <span class="err">{sync.error}</span>}
        {resizeError && <span class="err">{resizeError}</span>}
      </div>
      {loadError ? (
        <div class="empty" role="alert">
          <Icon name="alert" size={64} />
          <h2>無法開啟</h2>
          <p>{loadError}</p>
        </div>
      ) : noData && node.lastSyncedAt ? (
        <div class="empty">
          <Icon name="table" size={64} />
          <h2>這個表格還沒有欄位</h2>
          {canManage(node)
            ? <button class="btn primary" onClick={() => setStructure({ column: 'new' })} disabled={!online || sync?.unreachable}><Icon name="plus" size={18} />新增欄位</button>
            : <p>表格擁有者新增欄位後，這裡就會顯示資料。</p>}
        </div>
      ) : noData ? (
        <div class="empty">
          <Icon name="cloud-off" size={64} />
          <h2>{online ? '正在下載資料…' : '此表格尚未下載'}</h2>
          <p>{online ? '首次開啟需要從伺服器取得資料。' : '連線後開啟即可下載，並可用「圖釘」設為離線可用。'}</p>
        </div>
      ) : cards ? (
        <div class="grid cards" ref={gridRef} role="list" aria-label="資料列">
          <div class="grid-inner" style={{ height: `${(cardTops?.[count] ?? 0) + 2 * CARD_BASE}px` }}>{rows}</div>
        </div>
      ) : (
        <div class="grid" ref={gridRef} role="grid" aria-rowcount={count + 1}>
          <div class="grid-inner" style={{ height: `${ROW_H + (count + TAIL_ROWS) * ROW_H}px`, width: `${totalW}px` }}>
            <div class="grid-row head" style={{ width: `${totalW}px` }} role="row">
              {columns.map((c, ci) => {
                const s = activeSort?.find((x) => x.columnId === c.id)
                return (
                  <div key={c.id} class={`cell ${cellClass(c)}${frozenClass(ci)}${s ? ' sorted' : ''}`}
                    style={cellStyle(ci)} onClick={() => toggleSort(c)} role="columnheader"
                    aria-sort={s ? (s.mode === 'ASC' ? 'ascending' : 'descending') : 'none'} title={c.description || c.title}>
                    <span>{c.title}</span>
                    {s && <Icon name={s.mode === 'ASC' ? 'up' : 'down'} size={16} />}
                    {canResize && c.id > 0 && (
                      <span class="col-resize" role="separator" aria-orientation="vertical" aria-label={`調整「${c.title}」欄寬`}
                        onPointerDown={(e) => startResize(e as unknown as PointerEvent, c, widths[ci])} onClick={(e) => e.stopPropagation()} />
                    )}
                  </div>
                )
              })}
            </div>
            {rows}
          </div>
        </div>
      )}
      {(dialog === 'filter' || dialog === 'sort') && query && result && (
        <QueryDialog mode={dialog} node={node} columns={result.allColumns.length ? result.allColumns : result.columns}
          visibleColumns={result.columns} query={query} onApply={(q) => { updateQuery(q); setDialog(null) }} onClose={() => setDialog(null)} />
      )}
      {dialog === 'stats' && result && <StatsDialog node={node} columns={columns} onClose={() => setDialog(null)} />}
      {dialog === 'columns' && result && (
        <ColumnsDialog columns={result.columns} hidden={hidden} onClose={() => setDialog(null)}
          onApply={(h) => { setHidden(h); setMeta(`hide:${node.key}`, h); setDialog(null) }} />
      )}
      {editing && result && (
        <RowEditor key={editing === 'new' ? 'new' : 'copyOf' in editing ? `copy${editing.copyOf.id}` : editing.id}
          acc={acc} node={node} columns={result.columns}
          row={editing === 'new' || 'copyOf' in editing ? null : editing}
          template={editing !== 'new' && 'copyOf' in editing ? editing.copyOf : null}
          onDuplicate={addReason ? undefined : (r) => setEditing({ copyOf: r })}
          canUpdate={canUpdate} canDelete={canDelete} online={online} unreachable={sync?.unreachable} onClose={() => setEditing(null)} />
      )}
      {structure === 'table' && (
        <TableSettingsDialog acc={acc} node={node} columns={(result?.columns ?? []).filter((c) => c.id > 0)}
          onEditColumn={(id) => setStructure({ column: id })} onClose={() => setStructure(null)}
          hasQuery={!!query && (query.filter.length > 0 || query.sort.length > 0)}
          onNewView={(fromQuery) => {
            setStructure(null)
            setViewDialog({ kind: 'new', table: node, prefill: fromQuery && query ? { filter: query.filter, sort: query.sort } : undefined })
          }} />
      )}
      {exporting && result && <ExportDialog node={node} shown={result.count} total={result.total} onClose={() => setExporting(false)} />}
      {viewDialog && <ViewDialog key={viewDialog.kind} acc={acc} mode={viewDialog} onClose={() => setViewDialog(null)} />}
      {structure && typeof structure === 'object' && (structure.column === 'new' || editedColumn) && (
        <ColumnDialog key={String(structure.column)} acc={acc} node={node} column={structure.column === 'new' ? null : editedColumn!}
          onClose={() => setStructure('table')} />
      )}
    </>
  )
}

