// Statistics of the rows shown now (after filter and search), per shown column.
import { useEffect, useState } from 'preact/hooks'
import type { ColumnStats } from '../lib/stats'
import type { Column, NodeMeta } from '../lib/types'
import { kindOf } from '../lib/values'
import { Modal } from './modal'
import { queryClient } from './query-client'

const TOP = 6 // options listed per column; the rest are summed up

function fmtNumber(c: Column, n: number, extra = 0) {
  const k = kindOf(c)
  const dec = k === 'number' ? (c.numberDecimals ?? 0) + extra : extra
  const s = n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: Math.max(0, dec) })
  if (k === 'number-progress') return `${s}%`
  if (k === 'number-stars') return `${s} 星`
  return `${c.numberPrefix ?? ''}${s}${c.numberSuffix ?? ''}`
}

function Body({ c, s, count }: { c: Column; s: ColumnStats; count: number }) {
  const pct = (n: number) => count ? ` (${Math.round((n / count) * 100)}%)` : ''
  switch (s.kind) {
    case 'number':
      if (!s.filled) return <p class="hint">沒有數值</p>
      return (
        <dl class="info-dl">
          {kindOf(c) === 'number' && <><dt>加總</dt><dd>{fmtNumber(c, s.sum)}</dd></>}
          <dt>平均</dt><dd>{fmtNumber(c, s.sum / s.filled, 1)}</dd>
          <dt>最小／最大</dt><dd>{fmtNumber(c, s.min)}／{fmtNumber(c, s.max)}</dd>
          {s.filled < count && <><dt>有值</dt><dd>{s.filled} 列</dd></>}
        </dl>
      )
    case 'check':
      return <dl class="info-dl"><dt>已勾選</dt><dd>{s.checked} 列{pct(s.checked)}</dd></dl>
    case 'options': {
      if (!s.counts.length) return <p class="hint">都沒有選擇</p>
      const rest = s.counts.slice(TOP).reduce((a, x) => a + x.n, 0)
      return (
        <dl class="info-dl">
          {s.counts.slice(0, TOP).map((x) => <><dt>{x.label}</dt><dd>{x.n}{pct(x.n)}</dd></>)}
          {rest > 0 && <><dt>其他 {s.counts.length - TOP} 項</dt><dd>{rest}</dd></>}
          {s.filled < count && <><dt>未選擇</dt><dd>{count - s.filled}{pct(count - s.filled)}</dd></>}
        </dl>
      )
    }
    case 'range':
      if (!s.filled) return <p class="hint">沒有值</p>
      return (
        <dl class="info-dl">
          <dt>最早</dt><dd>{s.first}</dd><dt>最晚</dt><dd>{s.last}</dd>
          {s.filled < count && <><dt>有值</dt><dd>{s.filled} 列</dd></>}
        </dl>
      )
    case 'text':
      return <dl class="info-dl"><dt>有值</dt><dd>{s.filled} 列{pct(s.filled)}</dd><dt>不同的值</dt><dd>{s.distinct} 種</dd></dl>
  }
}

export function StatsDialog({ node, columns, onClose }: { node: NodeMeta; columns: Column[]; onClose: () => void }) {
  const [data, setData] = useState<{ stats: ColumnStats[]; count: number } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    queryClient.send({ type: 'stats', key: node.key, columnIds: columns.map((c) => c.id) }).then((r) => {
      if (r.type === 'stats') setData(r)
      else setError(r.type === 'error' ? r.message : 'unexpected answer')
    }, (e) => setError(String(e)))
  }, [])
  return (
    <Modal title="統計" onClose={onClose} footer={<button class="btn primary" onClick={onClose}>關閉</button>}>
      {error && <p class="notice error">無法計算：{error}</p>}
      {!data && !error && <p class="hint">計算中…</p>}
      {data && (
        <>
          <p class="hint">目前顯示的 {data.count} 列（套用篩選與搜尋後），依此裝置已同步的資料計算。</p>
          <div class="info-sections">
            {data.stats.map((s) => {
              const c = columns.find((x) => x.id === s.columnId)!
              return <section key={c.id}><h3>{c.title}</h3><Body c={c} s={s} count={data.count} /></section>
            })}
          </div>
        </>
      )}
    </Modal>
  )
}
