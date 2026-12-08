import type { CellValue, Column } from '../lib/types'
import { checkValue, display, isEmpty, kindOf, linkParts, optionLabel, safeHref } from '../lib/values'

export function columnWidth(c: Column): number {
  switch (kindOf(c)) {
    case 'number': case 'number-progress': return 110
    case 'number-stars': return 120
    case 'selection-check': return 80
    case 'datetime-date': case 'datetime-time': return 120
    case 'datetime': return 160
    case 'text-long': case 'text-rich': return 260
    default: return 180
  }
}

export function cellClass(c: Column): string {
  const k = kindOf(c)
  if (k === 'number') return 'num'
  if (k === 'selection-check') return 'check'
  return ''
}

/** Compact, non-HTML rendering of a cell (no innerHTML anywhere). */
export function CellView({ c, v }: { c: Column; v: CellValue }) {
  const k = kindOf(c)
  if (isEmpty(v) && k !== 'selection-check') return null
  switch (k) {
    case 'number-progress': {
      const n = Math.max(0, Math.min(100, Number(v) || 0))
      return <div class="progress" title={`${n}%`}><i style={{ width: `${n}%` }} /></div>
    }
    case 'number-stars': return <span class="stars">{display(c, v)}</span>
    case 'selection-check': return <span aria-label={checkValue(v) ? '是' : '否'}>{checkValue(v) ? '✓' : ''}</span>
    case 'selection': return <span class="chip">{optionLabel(c, v)}</span>
    case 'selection-multi':
      return <span>{(v as number[]).map((id) => <span class="chip" key={id}>{optionLabel(c, id)}</span>)}</span>
    case 'text-link': {
      const { title, url } = linkParts(v)
      const href = safeHref(url)
      return href
        ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{title}</a>
        : <span>{title}</span>
    }
    default: return <span>{display(c, v)}</span>
  }
}
