// Column type helpers: display, comparison and API serialization of cell values.
import type { CellValue, Column, StoredRow, UserGroupValue } from './types'

export type Kind =
  | 'text-line' | 'text-long' | 'text-rich' | 'text-link'
  | 'number' | 'number-progress' | 'number-stars'
  | 'selection' | 'selection-multi' | 'selection-check'
  | 'datetime' | 'datetime-date' | 'datetime-time'
  | 'usergroup' | 'relation' | 'unknown'

// Meta columns use negative ids (nextcloud/tables src/shared/constants.ts)
export const META_ID = -1
export const META_CREATED_BY = -2
export const META_UPDATED_BY = -3
export const META_CREATED_AT = -4
export const META_UPDATED_AT = -5

export function kindOf(c: Pick<Column, 'type' | 'subtype' | 'id'>): Kind {
  if (c.id === META_ID) return 'number'
  if (c.id === META_CREATED_BY || c.id === META_UPDATED_BY) return 'text-line'
  if (c.id === META_CREATED_AT || c.id === META_UPDATED_AT) return 'datetime'
  const st = c.subtype || ''
  switch (c.type) {
    case 'text':
      if (st === 'long') return 'text-long'
      if (st === 'rich') return 'text-rich'
      if (st === 'link') return 'text-link'
      return 'text-line'
    case 'number':
      if (st === 'progress') return 'number-progress'
      if (st === 'stars') return 'number-stars'
      return 'number'
    case 'selection':
      if (st === 'multi') return 'selection-multi'
      if (st === 'check') return 'selection-check'
      return 'selection'
    case 'datetime':
      if (st === 'date') return 'datetime-date'
      if (st === 'time') return 'datetime-time'
      return 'datetime'
    case 'usergroup': return 'usergroup'
    case 'relation': return 'relation'
    default: return 'unknown'
  }
}

export const META_COLUMNS: Column[] = [
  [META_ID, 'ID'], [META_CREATED_BY, '建立者'], [META_UPDATED_BY, '最後編輯者'],
  [META_CREATED_AT, '建立時間'], [META_UPDATED_AT, '最後編輯時間'],
].map(([id, title]) => ({
  id: id as number, tableId: 0, title: title as string, description: null, type: 'meta', subtype: '',
  mandatory: false, numberDefault: null, numberMin: null, numberMax: null, numberDecimals: 0,
  numberPrefix: '', numberSuffix: '', textDefault: null, textAllowedPattern: null, textMaxLength: null,
  selectionOptions: null, selectionDefault: null, datetimeDefault: null, usergroupMultipleItems: null,
}))

/** Raw value of a (meta) column for a row. */
export function cellOf(row: StoredRow, columnId: number): CellValue {
  switch (columnId) {
    case META_ID: return row.id
    case META_CREATED_BY: return row.createdBy
    case META_UPDATED_BY: return row.lastEditBy
    case META_CREATED_AT: return row.createdAt
    case META_UPDATED_AT: return row.lastEditAt
    default: return row.cells[columnId]
  }
}

export const isEmpty = (v: CellValue) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

export function optionLabel(c: Column, id: unknown): string {
  const n = typeof id === 'string' ? parseInt(id, 10) : id
  return c.selectionOptions?.find((o) => o.id === n)?.label ?? ''
}

export function checkValue(v: CellValue): boolean {
  return v === true || v === 'true' || v === 1 || v === '1' || v === 'yes'
}

/** Text links may be stored as JSON {title, value, providerId}. */
/**
 * A link cell. Tables stores it as JSON {"title","value","providerId"}; providerId is the
 * link picker that made it (url, files, contacts). Old rows may hold a bare URL.
 */
export function linkParts(v: CellValue): { title: string; url: string; providerId: string } {
  if (typeof v !== 'string' || !v) return { title: '', url: '', providerId: 'url' }
  if (v.startsWith('{')) {
    try {
      const o = JSON.parse(v) as { title?: string; value?: string; providerId?: string }
      return { title: o.title || o.value || '', url: o.value || '', providerId: o.providerId || 'url' }
    } catch { /* plain string */ }
  }
  return { title: v, url: v, providerId: 'url' }
}

/**
 * The stored form of a link: always JSON. A bare URL would be run through the server's old
 * URL regex, which cuts top-level domains longer than three letters (".museum" → ".mus").
 * Without a title the URL is the title, as the server does for a bare URL.
 */
export function makeLink(url: string, title = '', providerId = 'url'): string | null {
  const u = url.trim()
  if (!u) return null
  return JSON.stringify({ title: title.trim() || u, value: u, providerId })
}

/** The link providers a column allows (empty pattern: the server checks none). */
export function linkProviders(c: Column): string[] | null {
  const p = (c.textAllowedPattern ?? '').trim()
  return p ? p.split(',').map((x) => x.trim()).filter(Boolean) : null
}

export function safeHref(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null
  } catch {
    return null
  }
}

/** Strip markdown/HTML from rich text for compact display (never rendered as HTML). */
/** Rich text (Markdown) as one line of plain text, for the list, search and widths. Kept cheap: regular expressions only. */
export function plainText(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/gm, '') // list and task markers
    .replace(/^\s*(?:#{1,6}|>)\s*/gm, '') // headings, quotes
    .replace(/!?\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1') // links and images, also with (…) in the address
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function numFmt(c: Column, v: CellValue): string {
  if (isEmpty(v)) return ''
  const n = typeof v === 'number' ? v : parseFloat(String(v))
  if (Number.isNaN(n)) return String(v)
  const d = c.numberDecimals ?? undefined
  const s = d !== undefined && d !== null ? n.toFixed(d) : String(n)
  return `${c.numberPrefix ?? ''}${s}${c.numberSuffix ?? ''}`
}

/** Human readable representation, used for display, search and label-based filters. */
export function display(c: Column, v: CellValue): string {
  const k = kindOf(c)
  if (isEmpty(v)) return k === 'selection-check' ? '✗' : ''
  switch (k) {
    case 'number': return c.id === META_ID ? String(v) : numFmt(c, v)
    case 'number-progress': return `${v}%`
    case 'number-stars': {
      const n = Math.max(0, Math.min(5, Math.round(Number(v) || 0)))
      return '★'.repeat(n) + '☆'.repeat(5 - n)
    }
    case 'selection': return optionLabel(c, v)
    case 'selection-multi':
      return Array.isArray(v) ? (v as unknown[]).map((id) => optionLabel(c, id)).filter(Boolean).join(', ') : ''
    case 'selection-check': return checkValue(v) ? '✓' : '✗'
    case 'text-link': return linkParts(v).title
    case 'text-rich': return plainText(String(v))
    case 'usergroup':
      return Array.isArray(v) ? (v as UserGroupValue[]).map((u) => u.displayName || u.id).join(', ') : ''
    case 'datetime': return String(v).slice(0, 16).replace('T', ' ')
    default:
      return typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Comparison key extraction for sorting. Empty values sort first in ASC (like Tables web). */
export function compareCells(c: Column, a: CellValue, b: CellValue): number {
  const ea = isEmpty(a), eb = isEmpty(b)
  const k = kindOf(c)
  if (k === 'selection-check') return Number(checkValue(a)) - Number(checkValue(b))
  if (ea || eb) return ea && eb ? 0 : ea ? -1 : 1
  switch (k) {
    case 'number': case 'number-progress': case 'number-stars': {
      const x = Number(a), y = Number(b)
      return x < y ? -1 : x > y ? 1 : 0
    }
    case 'datetime': case 'datetime-date': case 'datetime-time': {
      // normalized ISO-like strings compare lexically
      const x = String(a), y = String(b)
      return x < y ? -1 : x > y ? 1 : 0
    }
    default:
      return collator.compare(display(c, a), display(c, b))
  }
}

/** Deep-ish equality for change detection. */
export function sameValue(a: CellValue, b: CellValue): boolean {
  if (isEmpty(a) && isEmpty(b)) return true
  if (a === b) return true
  // JSON strings (links) may differ only in escaping ("\/" from PHP)
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('{') && b.startsWith('{')) {
    try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)) } catch { /* compare as text */ }
  }
  if (typeof a === 'number' || typeof b === 'number') {
    if (isEmpty(a) || isEmpty(b)) return false
    return Number(a) === Number(b)
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Value as sent to the API v1 `data` object. */
export function toApiValue(c: Column, v: CellValue): unknown {
  const k = kindOf(c)
  switch (k) {
    case 'number': case 'number-progress': case 'number-stars':
      return isEmpty(v) ? '' : Number(v)
    case 'selection':
      return isEmpty(v) ? '' : Number(v)
    case 'selection-multi':
      return Array.isArray(v) ? v.map(Number) : []
    case 'selection-check':
      return checkValue(v) ? 'true' : 'false'
    case 'usergroup':
      return Array.isArray(v) ? v : []
    case 'text-link': {
      if (isEmpty(v)) return ''
      const p = linkParts(v)
      return makeLink(p.url, p.title, p.providerId) ?? ''
    }
    default:
      return v ?? ''
  }
}

/** Normalize to the representation the server returns, so local overlays look like server rows. */
export function normalizeLocal(c: Column, v: CellValue): CellValue {
  const k = kindOf(c)
  switch (k) {
    case 'selection-check': return checkValue(v) ? 'true' : 'false'
    case 'number': case 'number-progress': case 'number-stars':
      return isEmpty(v) ? null : Number(v)
    case 'selection': return isEmpty(v) ? null : Number(v)
    case 'text-link': {
      if (isEmpty(v)) return v
      const p = linkParts(v)
      return makeLink(p.url, p.title, p.providerId)
    }
    default: return v
  }
}

export function defaultValue(c: Column): CellValue {
  const k = kindOf(c)
  switch (k) {
    case 'number': case 'number-progress': case 'number-stars':
      return c.numberDefault ?? null
    case 'selection':
      return c.selectionDefault ? parseInt(c.selectionDefault, 10) : null
    case 'selection-multi':
      try { return c.selectionDefault ? JSON.parse(c.selectionDefault) : [] } catch { return [] }
    case 'selection-check':
      return c.selectionDefault === 'true' ? 'true' : 'false'
    case 'datetime': case 'datetime-date': case 'datetime-time': {
      if (c.datetimeDefault === 'today') {
        const d = new Date()
        const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
        return k === 'datetime-date' ? date : k === 'datetime-time' ? time : `${date} ${time}`
      }
      return ''
    }
    case 'usergroup': return []
    default: return c.textDefault ?? ''
  }
}

export const pad = (n: number) => String(n).padStart(2, '0')

/** Client-side validation mirroring server rules; returns an error message or null. */
export function validate(c: Column, v: CellValue): string | null {
  const k = kindOf(c)
  if (c.mandatory && isEmpty(v) && k !== 'selection-check') return '必填'
  if (isEmpty(v)) return null
  if (k === 'number' || k === 'number-progress' || k === 'number-stars') {
    const n = Number(v)
    if (Number.isNaN(n)) return '需為數字'
    if (c.numberMin !== null && c.numberMin !== undefined && n < c.numberMin) return `不可小於 ${c.numberMin}`
    if (c.numberMax !== null && c.numberMax !== undefined && n > c.numberMax) return `不可大於 ${c.numberMax}`
  }
  if (k === 'text-link') {
    const p = linkParts(v)
    if (p.providerId === 'url') {
      let ok = false
      try { const u = new URL(p.url); ok = u.protocol === 'http:' || u.protocol === 'https:' } catch { /* not a URL */ }
      if (!ok) return '需為 http:// 或 https:// 開頭的網址'
    }
    const allowed = linkProviders(c)
    if (allowed && !allowed.includes(p.providerId)) return p.providerId === 'url' ? '此欄位不接受網址連結' : '此欄位不接受這種連結'
  }
  if (k === 'text-line' && typeof v === 'string') {
    if (c.textMaxLength && c.textMaxLength > 0 && v.length > c.textMaxLength) return `最多 ${c.textMaxLength} 字`
    if (c.textAllowedPattern) {
      try { if (!new RegExp(c.textAllowedPattern).test(v)) return '格式不符' } catch { /* bad server regex */ }
    }
  }
  return null
}

/**
 * Tables reports times as "Y-m-d H:i:s" in UTC (Nextcloud runs PHP in UTC). Shown in the
 * device's time zone as "YYYY-MM-DD HH:mm"; anything else is shown as given.
 */
export function formatServerTime(s: string | null | undefined): string {
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (!m) return s
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Card layout: whether a field has something to show (unchecked boxes count as empty). */
export function cardFieldShown(c: Column, v: CellValue): boolean {
  const k = kindOf(c)
  if (k === 'selection-check') return checkValue(v)
  return !isEmpty(v)
}
