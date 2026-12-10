// Column widths fitted to their content. The grid is virtualized (only visible rows are in
// the DOM), so widths cannot come from layout: they are computed from the cached rows in
// the query worker. A few values much longer than the rest of the column (over 25% wider
// than the 95th percentile) do not widen it; they are cut with an ellipsis as before.
import type { CellValue, Column, StoredRow } from './types'
import { display, isEmpty, kindOf, optionLabel } from './values'

/** Width of `text` in CSS pixels for a CSS font shorthand. */
export type Measure = (text: string, font: string) => number

// keep in sync with styles.css (.cell padding, .chip, header font, body font size)
const CELL_PAD = 20 + 1 + 2 // padding 0 10px + border-right + slack for sub-pixel text widths
const CHIP_PAD = 16 + 4 // .chip padding 0 8px + margin-right
const SORT_ICON = 4 + 16 // gap + icon shown when the column is sorted
const MIN_W = 64
const SAMPLE = 1000 // rows looked at per column, spread over the table (bounds the cost on slow phones)

function maxWidth(c: Column): number {
  const k = kindOf(c)
  return k === 'text-long' || k === 'text-rich' ? 420 : 320
}


/** The widest value, unless the widest few are outliers: then the 95th percentile. */
function contentWidth(values: number[]): number {
  if (!values.length) return 0
  values.sort((a, b) => a - b)
  const max = values[values.length - 1]
  const p95 = values[Math.min(values.length - 1, Math.floor(values.length * 0.95))]
  return max <= p95 * 1.25 ? max : p95
}

export function fitColumnWidths(columns: Column[], rows: StoredRow[], fontFamily: string, measure: Measure, firstColumnId?: number): Record<number, number> {
  const body = `400 15px ${fontFamily}`
  const first = `500 15px ${fontFamily}`
  const head = `600 13px ${fontFamily}`
  const chip = `400 13px ${fontFamily}`
  const cache = new Map<string, number>()
  const m = (text: string, font: string) => {
    const key = font.length + font + text
    let w = cache.get(key)
    if (w === undefined) { w = measure(text, font); cache.set(key, w) }
    return w
  }
  const step = Math.max(1, rows.length / SAMPLE)
  const out: Record<number, number> = {}
  for (const c of columns) {
    const headW = m(c.title, head) + SORT_ICON
    const k = kindOf(c)
    if (k === 'number-progress') { out[c.id] = Math.ceil(Math.max(110, headW + CELL_PAD)); continue } // a bar, not text
    const font = c.id === firstColumnId ? first : body
    const widths: number[] = []
    for (let i = 0; i < rows.length; i += step) {
      const v: CellValue = rows[Math.floor(i)].cells[c.id]
      if (isEmpty(v) && k !== 'selection-check') continue
      if (k === 'selection') widths.push(m(optionLabel(c, v), chip) + CHIP_PAD)
      else if (k === 'selection-multi' && Array.isArray(v)) {
        widths.push((v as unknown[]).reduce<number>((sum, id) => sum + m(optionLabel(c, id), chip) + CHIP_PAD, 0))
      } else if (k === 'number-stars') widths.push(m(display(c, v), font) + 5) // letter-spacing 1px
      else widths.push(m(display(c, v).replace(/\s+/g, ' '), font))
    }
    const content = contentWidth(widths)
    out[c.id] = Math.ceil(Math.min(maxWidth(c), Math.max(MIN_W, headW + CELL_PAD, content + CELL_PAD)))
  }
  return out
}

/** Character-count estimate when the worker has no canvas to measure with. */
export const estimateWidth: Measure = (text, font) => {
  const px = Number(/(\d+)px/.exec(font)?.[1] ?? 15)
  let units = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    // CJK, fullwidth forms, Hangul and emoji take about a full em
    units += code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) || code >= 0x1f300) ? 1 : 0.55
  }
  return units * px
}

/** Canvas measurement where available (OffscreenCanvas in workers), else the estimate. */
export function canvasMeasure(): Measure {
  try {
    const ctx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : null
    if (!ctx) return estimateWidth
    let current = ''
    return (text, font) => {
      if (font !== current) { ctx.font = font; current = font } // the canvas normalizes the string it keeps
      return ctx.measureText(text).width
    }
  } catch {
    return estimateWidth
  }
}
