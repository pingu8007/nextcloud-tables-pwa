// How much wider text is drawn on the page than a canvas measures it at the same CSS font.
// Usually 1. Text scaling in the browser or the system (Android Chrome's accessibility
// "text scaling", for one) enlarges page text but not canvas text, so widths computed with a
// canvas (column widths in the query worker) or with fixed text sizes (the header) would come
// out too small. The device pixel ratio does not matter here: both sides are in CSS pixels.
const SAMPLE = '表格欄位 Table 2026-12-31 ABCxyz'

let cached: number | null = null

export function textScale(): number {
  if (cached !== null) return cached
  try {
    const font = `400 15px ${getComputedStyle(document.body).fontFamily}`
    const span = document.createElement('span')
    span.textContent = SAMPLE
    Object.assign(span.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', font, left: '-9999px', top: '0' })
    document.body.appendChild(span)
    const dom = span.getBoundingClientRect().width
    span.remove()
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx || !dom) return (cached = 1)
    ctx.font = font
    const canvas = ctx.measureText(SAMPLE).width
    // ignore tiny differences (sub-pixel layout); never shrink
    const r = canvas ? dom / canvas : 1
    cached = r > 1.02 ? Math.min(r, 3) : 1
  } catch {
    cached = 1
  }
  return cached
}
