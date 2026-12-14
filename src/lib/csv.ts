// CSV export of cached rows (works offline). One column per shown column, in the shown
// order; values are written for reading and reuse in a spreadsheet: numbers without prefix
// or suffix, choices by label, check as true/false, rich text as its Markdown, links as
// their address. UTF-8 with a byte order mark (so Excel detects it), CRLF line ends.
import type { CellValue, Column, StoredRow } from './types'
import { cellOf, display, isEmpty, kindOf, linkParts, optionLabel } from './values'

export function exportValue(c: Column, v: CellValue): string {
  const k = kindOf(c)
  if (k === 'selection-check') return isEmpty(v) ? 'false' : String(v === true || v === 'true')
  if (isEmpty(v)) return ''
  switch (k) {
    case 'number': case 'number-stars': case 'number-progress': return String(v)
    case 'selection': return optionLabel(c, v)
    case 'selection-multi': return Array.isArray(v) ? (v as unknown[]).map((id) => optionLabel(c, id)).filter(Boolean).join(', ') : ''
    case 'text-rich': case 'text-long': case 'text-line': return String(v)
    case 'text-link': { const p = linkParts(v); return p.url || p.title }
    default: return display(c, v)
  }
}

const NUMERIC = new Set(['number', 'number-stars', 'number-progress'])

/** One CSV field. Text starting with = + - @ (or a tab/CR) is prefixed with ' so spreadsheets do not run it as a formula. */
export function csvField(s: string, numeric = false): string {
  const safe = !numeric && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function toCsv(columns: Column[], rows: StoredRow[]): string {
  const lines = [columns.map((c) => csvField(c.title)).join(',')]
  for (const r of rows) {
    lines.push(columns.map((c) => {
      const v = cellOf(r, c.id)
      return csvField(exportValue(c, v), NUMERIC.has(kindOf(c)) && !isEmpty(v))
    }).join(','))
  }
  return '﻿' + lines.join('\r\n') + '\r\n'
}
