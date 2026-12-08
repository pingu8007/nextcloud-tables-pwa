// Offline filter/sort engine. Semantics follow the Tables web frontend
// (src/shared/components/ncTable/mixins/columnsTypes/*.js) and the server-side
// placeholder resolution (lib/Helper/ColumnsHelper.php).
import type { CellValue, Column, FilterRule, SortRule, StoredRow, UserGroupValue } from './types'
import { cellOf, checkValue, compareCells, display, isEmpty, kindOf, META_COLUMNS, pad } from './values'

export interface QueryContext {
  userId: string
  displayName: string
  now?: Date
}

export const OPERATORS: Record<string, string> = {
  'contains': '包含',
  'does-not-contain': '不包含',
  'contains-item': '包含項目',
  'begins-with': '開頭為',
  'ends-with': '結尾為',
  'is-equal': '等於',
  'is-not-equal': '不等於',
  'is-greater-than': '大於',
  'is-greater-than-or-equal': '大於等於',
  'is-lower-than': '小於',
  'is-lower-than-or-equal': '小於等於',
  'is-empty': '為空',
  'is-not-empty': '不為空',
}

export const NO_VALUE_OPERATORS = new Set(['is-empty', 'is-not-empty'])

/** Operators offered per column kind (from filter.js `goodFor`). */
export function operatorsFor(c: Column): string[] {
  const k = kindOf(c)
  const text = ['contains', 'does-not-contain', 'begins-with', 'ends-with', 'is-equal', 'is-not-equal', 'is-empty', 'is-not-empty']
  const cmp = ['is-equal', 'is-not-equal', 'is-greater-than', 'is-greater-than-or-equal', 'is-lower-than', 'is-lower-than-or-equal', 'is-empty', 'is-not-empty']
  switch (k) {
    case 'text-line': case 'text-link': return text
    case 'text-long': case 'text-rich': return ['contains', 'does-not-contain', 'is-empty', 'is-not-empty']
    case 'number': case 'number-progress': case 'number-stars':
    case 'datetime': case 'datetime-date': case 'datetime-time': return cmp
    case 'selection': case 'selection-multi':
      return ['contains-item', 'contains', 'does-not-contain', 'is-equal', 'is-not-equal', 'is-empty', 'is-not-empty']
    case 'selection-check': return ['is-equal', 'is-not-equal', 'is-empty']
    case 'usergroup': case 'relation':
      return ['contains', 'does-not-contain', 'is-equal', 'is-not-equal', 'is-empty', 'is-not-empty']
    default: return text
  }
}

const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Resolve "@..." placeholders. Returns the original value if not a known placeholder. */
export function resolveMagic(value: string, ctx: QueryContext): string {
  if (!value.startsWith('@')) return value
  if (value.startsWith('@selection-id-')) return value // handled by selection matcher
  const [nameRaw, extra] = value.split(':', 2)
  const name = nameRaw.slice(1)
  const now = ctx.now ?? new Date()
  const shift = (days: number) => { const d = new Date(now); d.setDate(d.getDate() + days); return ymd(d) }
  switch (name) {
    case 'me': return ctx.userId
    case 'my-name': return ctx.displayName
    case 'checked': return 'true'
    case 'unchecked': return 'false'
    case 'stars-0': case 'stars-1': case 'stars-2': case 'stars-3': case 'stars-4': case 'stars-5':
      return name.slice(6)
    case 'datetime-date-today': return ymd(now)
    case 'datetime-date-start-of-year': return `${now.getFullYear()}-01-01`
    case 'datetime-date-start-of-month': return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`
    case 'datetime-date-start-of-week': return shift(-now.getDay())
    case 'datetime-time-now': return hm(now)
    case 'datetime-now': return `${ymd(now)} ${hm(now)}`
    case 'datetime-exact-date': return extra ?? ''
    case 'datetime-days-ahead': return shift(Math.max(0, parseInt(extra ?? '0', 10) || 0))
    case 'datetime-days-ago': return shift(-Math.max(0, parseInt(extra ?? '0', 10) || 0))
    default: return value
  }
}

function normDate(kind: string, s: string): string {
  s = s.trim().replace('T', ' ')
  if (kind === 'datetime') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + ' 00:00'
    return s.slice(0, 16)
  }
  if (kind === 'datetime-date') return s.slice(0, 10)
  if (kind === 'datetime-time') return s.slice(0, 5)
  return s
}

const cmpOps: Record<string, (c: number) => boolean> = {
  'is-equal': (c) => c === 0,
  'is-not-equal': (c) => c !== 0,
  'is-greater-than': (c) => c > 0,
  'is-greater-than-or-equal': (c) => c >= 0,
  'is-lower-than': (c) => c < 0,
  'is-lower-than-or-equal': (c) => c <= 0,
}

function strOp(op: string, cell: string, fv: string): boolean {
  switch (op) {
    case 'contains': return cell.includes(fv)
    case 'does-not-contain': return !cell.includes(fv)
    case 'begins-with': return cell.startsWith(fv)
    case 'ends-with': return cell.endsWith(fv)
    case 'is-equal': return cell === fv
    case 'is-not-equal': return cell !== fv
    case 'is-empty': return !cell
    case 'is-not-empty': return !!cell
    default: return true // unknown operator: do not hide data
  }
}

export function matchRule(c: Column, v: CellValue, rule: FilterRule, ctx: QueryContext): boolean {
  const op = rule.operator
  const k = kindOf(c)
  if (op === 'is-empty') return k === 'selection-check' ? (v === null || v === undefined || v === '') : isEmpty(v)
  if (op === 'is-not-empty') return !isEmpty(v)

  const rawFv = rule.value
  const fvStr = typeof rawFv === 'string' ? resolveMagic(rawFv, ctx) : typeof rawFv === 'number' ? String(rawFv) : ''

  switch (k) {
    case 'number': case 'number-progress': case 'number-stars': {
      if (isEmpty(v)) return op === 'is-not-equal'
      const a = Number(v), b = parseFloat(fvStr)
      if (Number.isNaN(b)) return true
      const f = cmpOps[op]
      return f ? f(a < b ? -1 : a > b ? 1 : 0) : true
    }
    case 'datetime': case 'datetime-date': case 'datetime-time': {
      if (isEmpty(v)) return op === 'is-not-equal'
      if (!fvStr) return true
      const a = normDate(k, String(v)), b = normDate(k, fvStr)
      const f = cmpOps[op]
      return f ? f(a < b ? -1 : a > b ? 1 : 0) : true
    }
    case 'selection-check': {
      const want = ['true', 'yes', '1'].includes(fvStr.toLowerCase().trim())
      const have = checkValue(v)
      if (op === 'is-equal') return have === want
      if (op === 'is-not-equal') return have !== want
      return true
    }
    case 'selection': case 'selection-multi': {
      const ids: number[] = k === 'selection'
        ? (isEmpty(v) ? [] : [Number(v)])
        : (Array.isArray(v) ? (v as unknown[]).map(Number) : [])
      if (op === 'contains-item') {
        const want = Array.isArray(rawFv) ? rawFv.map((o) => o.id) : []
        if (!want.length) return true
        return ids.some((id) => want.includes(id))
      }
      if (fvStr.startsWith('@selection-id-')) {
        const id = parseInt(fvStr.slice(14), 10)
        const has = ids.includes(id)
        if (op === 'is-equal' || op === 'contains') return has
        if (op === 'is-not-equal' || op === 'does-not-contain') return !has
        return true
      }
      return strOp(op, display(c, v).toLowerCase(), fvStr.toLowerCase())
    }
    case 'usergroup': {
      const list = Array.isArray(v) ? (v as UserGroupValue[]) : []
      if (rawFv === '@me') {
        const has = list.some((u) => u.type === 0 && u.id === ctx.userId)
        return op === 'is-not-equal' || op === 'does-not-contain' ? !has : has
      }
      return strOp(op, display(c, v).toLowerCase(), fvStr.toLowerCase())
    }
    default: {
      const cell = display(c, v).toLowerCase()
      // text-line semantics: an empty cell only matches is-empty
      if (!cell) return false
      return strOp(op, cell, fvStr.toLowerCase())
    }
  }
}

export type ColumnMap = Map<number, Column>

export function columnMap(columns: Column[]): ColumnMap {
  const m = new Map<number, Column>()
  for (const c of META_COLUMNS) m.set(c.id, c)
  for (const c of columns) m.set(c.id, c)
  return m
}

/** Groups are OR-ed, rules within a group are AND-ed. Empty filter matches everything. */
export function matchFilter(row: StoredRow, groups: FilterRule[][] | undefined, cols: ColumnMap, ctx: QueryContext): boolean {
  if (!groups || groups.length === 0) return true
  let anyGroup = false
  for (const g of groups) {
    if (!g || g.length === 0) continue
    anyGroup = true
    let ok = true
    for (const r of g) {
      const c = cols.get(r.columnId)
      if (!c) continue // column not visible/unknown: ignore rule
      if (!matchRule(c, cellOf(row, c.id), r, ctx)) { ok = false; break }
    }
    if (ok) return true
  }
  return !anyGroup
}

export function matchSearch(row: StoredRow, needle: string, cols: Column[]): boolean {
  if (!needle) return true
  const n = needle.toLowerCase()
  for (const c of cols) {
    if (display(c, cellOf(row, c.id)).toLowerCase().includes(n)) return true
  }
  return false
}

export function sorter(rules: SortRule[], cols: ColumnMap): (a: StoredRow, b: StoredRow) => number {
  const active = rules.filter((r) => cols.has(r.columnId))
  return (a, b) => {
    for (const r of active) {
      const c = cols.get(r.columnId)!
      const d = compareCells(c, cellOf(a, c.id), cellOf(b, c.id))
      if (d !== 0) return r.mode === 'DESC' ? -d : d
    }
    // stable fallback: offline-created rows (negative ids) last, then by id
    if ((a.id < 0) !== (b.id < 0)) return a.id < 0 ? 1 : -1
    return Math.abs(a.id) - Math.abs(b.id)
  }
}
