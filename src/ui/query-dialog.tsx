import { useState } from 'preact/hooks'
import { NO_VALUE_OPERATORS, OPERATORS, operatorsFor } from '../lib/query'
import type { Column, FilterRule, LocalQuery, NodeMeta, SortRule } from '../lib/types'
import { kindOf, META_COLUMNS } from '../lib/values'
import { Icon } from './icons'
import { Modal } from './modal'

const DATE_MAGIC: [string, string][] = [
  ['@datetime-date-today', '今天'],
  ['@datetime-date-start-of-week', '本週開始'],
  ['@datetime-date-start-of-month', '本月開始'],
  ['@datetime-date-start-of-year', '今年開始'],
  ['@datetime-now', '現在'],
]

function ValueInput({ c, rule, onChange }: { c: Column; rule: FilterRule; onChange: (v: FilterRule['value']) => void }) {
  const k = kindOf(c)
  const v = rule.value
  if (NO_VALUE_OPERATORS.has(rule.operator)) return <span />
  if ((k === 'selection' || k === 'selection-multi') && rule.operator === 'contains-item') {
    const sel = Array.isArray(v) ? v.map((o) => o.id) : []
    return (
      <div class="multi">
        {(c.selectionOptions ?? []).filter((o) => !o.deleted).map((o) => {
          const on = sel.includes(o.id)
          return (
            <label key={o.id} class={on ? 'on' : ''}>
              <input type="checkbox" checked={on} onChange={() => {
                const next = on ? sel.filter((x) => x !== o.id) : [...sel, o.id]
                onChange(next.map((id) => ({ id, label: c.selectionOptions!.find((x) => x.id === id)!.label })))
              }} />{o.label}
            </label>
          )
        })}
      </div>
    )
  }
  if ((k === 'selection' || k === 'selection-multi') && (rule.operator === 'is-equal' || rule.operator === 'is-not-equal')) {
    return (
      <select value={String(v)} onChange={(e) => onChange(e.currentTarget.value)} aria-label="值">
        <option value="">—</option>
        {(c.selectionOptions ?? []).map((o) => <option key={o.id} value={`@selection-id-${o.id}`}>{o.label}</option>)}
      </select>
    )
  }
  if (k === 'selection-check') {
    return (
      <select value={String(v || '@checked')} onChange={(e) => onChange(e.currentTarget.value)} aria-label="值">
        <option value="@checked">已勾選</option>
        <option value="@unchecked">未勾選</option>
      </select>
    )
  }
  if (k === 'number-stars') {
    return (
      <select value={String(v)} onChange={(e) => onChange(e.currentTarget.value)} aria-label="值">
        {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={`@stars-${n}`}>{'★'.repeat(n) + '☆'.repeat(5 - n)}</option>)}
      </select>
    )
  }
  if (k === 'datetime' || k === 'datetime-date' || k === 'datetime-time') {
    const s = typeof v === 'string' ? v : ''
    const isMagic = s.startsWith('@')
    const inputType = k === 'datetime-time' ? 'time' : k === 'datetime' ? 'datetime-local' : 'date'
    return (
      <div style={{ display: 'flex', gap: '6px' }}>
        {k !== 'datetime-time' && (
          <select value={isMagic ? s : ''} onChange={(e) => onChange(e.currentTarget.value)} aria-label="相對日期">
            <option value="">自訂</option>
            {DATE_MAGIC.map(([m, l]) => <option key={m} value={m}>{l}</option>)}
          </select>
        )}
        {!isMagic && (
          <input type={inputType} value={k === 'datetime' ? s.replace(' ', 'T') : s}
            onInput={(e) => onChange(e.currentTarget.value.replace('T', ' '))} aria-label="值" />
        )}
      </div>
    )
  }
  if (k === 'number' || k === 'number-progress') {
    return <input type="number" value={String(v ?? '')} onInput={(e) => onChange(e.currentTarget.value)} aria-label="值" step="any" />
  }
  return <input type="text" value={String(v ?? '')} onInput={(e) => onChange(e.currentTarget.value)} aria-label="值"
    placeholder={k === 'usergroup' || k === 'text-line' ? '可用 @me 代表自己' : ''} />
}

const initialValue = (c: Column, op: string): FilterRule['value'] => {
  const k = kindOf(c)
  if (op === 'contains-item') return []
  if (k === 'selection-check') return '@checked'
  if (k === 'number-stars') return '@stars-0'
  return ''
}

/**
 * Filter groups: groups are OR-ed, rules inside a group AND-ed (the model of Tables views).
 * `pick`: columns offered; `all`: every column a rule may refer to.
 */
export function FilterEditor({ filter, onChange, pick, all }: {
  filter: FilterRule[][]; onChange: (f: FilterRule[][]) => void; pick: Column[]; all: Column[]
}) {
  const colById = new Map(all.map((c) => [c.id, c]))
  const newRule = (): FilterRule => {
    const c = pick[0]
    const operator = operatorsFor(c)[0]
    return { columnId: c.id, operator, value: initialValue(c, operator) }
  }
  const setRule = (gi: number, ri: number, patch: Partial<FilterRule>) => {
    onChange(filter.map((g, i) => i !== gi ? g : g.map((r, j) => {
      if (j !== ri) return r
      const next = { ...r, ...patch }
      if (patch.columnId !== undefined && patch.columnId !== r.columnId) {
        const ops = operatorsFor(colById.get(patch.columnId)!)
        next.operator = ops.includes(r.operator) ? r.operator : ops[0]
        next.value = initialValue(colById.get(patch.columnId)!, next.operator)
      }
      if (patch.operator && (patch.operator === 'contains-item') !== (r.operator === 'contains-item')) {
        next.value = initialValue(colById.get(next.columnId)!, patch.operator)
      }
      return next
    })))
  }
  const removeRule = (gi: number, ri: number) =>
    onChange(filter.map((g, i) => i !== gi ? g : g.filter((_, j) => j !== ri)).filter((g) => g.length > 0))
  return (
    <>
      {filter.map((g, gi) => (
        <div key={gi}>
          {gi > 0 && <div class="group-sep">或</div>}
          <div class="group">
            {g.map((r, ri) => {
              const c = colById.get(r.columnId) ?? pick[0]
              return (
                <div class="rule" key={ri}>
                  <select value={r.columnId} onChange={(e) => setRule(gi, ri, { columnId: Number(e.currentTarget.value) })} aria-label="欄位">
                    {pick.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                  </select>
                  <select value={r.operator} onChange={(e) => setRule(gi, ri, { operator: e.currentTarget.value })} aria-label="條件">
                    {operatorsFor(c).map((o) => <option key={o} value={o}>{OPERATORS[o]}</option>)}
                  </select>
                  <div class="rule-value"><ValueInput c={c} rule={r} onChange={(value) => setRule(gi, ri, { value })} /></div>
                  <button type="button" class="btn icon-only" onClick={() => removeRule(gi, ri)} aria-label="移除條件"><Icon name="delete" size={18} /></button>
                </div>
              )
            })}
            <button type="button" class="btn" onClick={() => onChange(filter.map((x, i) => i === gi ? [...x, newRule()] : x))}>
              <Icon name="plus" size={18} />且
            </button>
          </div>
        </div>
      ))}
      <button type="button" class="btn" onClick={() => onChange([...filter, [newRule()]])}>
        <Icon name="plus" size={18} />{filter.length ? '新增「或」條件組' : '新增篩選條件'}
      </button>
    </>
  )
}

/** Sort rules, applied in order. */
export function SortEditor({ sort, onChange, pick }: { sort: SortRule[]; onChange: (s: SortRule[]) => void; pick: Column[] }) {
  const move = (i: number, d: number) => {
    const n = sort.slice(); const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n)
  }
  return (
    <>
      {sort.map((s, i) => (
        <div class="sort-rule" key={i}>
          <select value={s.columnId} onChange={(e) => onChange(sort.map((r, j) => j === i ? { ...r, columnId: Number(e.currentTarget.value) } : r))} aria-label="欄位">
            {pick.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          <select value={s.mode} onChange={(e) => onChange(sort.map((r, j) => j === i ? { ...r, mode: e.currentTarget.value as 'ASC' | 'DESC' } : r))} aria-label="方向">
            <option value="ASC">遞增</option>
            <option value="DESC">遞減</option>
          </select>
          <button type="button" class="btn icon-only" disabled={i === 0} onClick={() => move(i, -1)} aria-label="上移"><Icon name="up" /></button>
          <button type="button" class="btn icon-only" disabled={i === sort.length - 1} onClick={() => move(i, 1)} aria-label="下移"><Icon name="down" /></button>
          <button type="button" class="btn icon-only" onClick={() => onChange(sort.filter((_, j) => j !== i))} aria-label="移除"><Icon name="delete" size={18} /></button>
        </div>
      ))}
      <button type="button" class="btn" onClick={() => onChange([...sort, { columnId: pick[0].id, mode: 'ASC' }])}><Icon name="plus" size={18} />新增排序條件</button>
    </>
  )
}

export function QueryDialog({ mode, node, columns, visibleColumns, query, onApply, onClose }: {
  mode: 'filter' | 'sort'
  node: NodeMeta
  columns: Column[]
  visibleColumns: Column[]
  query: LocalQuery
  onApply: (q: LocalQuery) => void
  onClose: () => void
}) {
  const [filter, setFilter] = useState<FilterRule[][]>(() => structuredClone(query.filter))
  const [sort, setSort] = useState<SortRule[]>(() => structuredClone(query.sort))
  const [useDefaults, setUseDefaults] = useState(query.useViewDefaults)
  // only columns visible in this node can be used (view columns may be a subset)
  const allCols = [...visibleColumns, ...META_COLUMNS]
  const colById = new Map([...columns, ...META_COLUMNS].map((c) => [c.id, c]))

  const apply = () => onApply({ ...query, filter: filter.filter((g) => g.length), sort, useViewDefaults: useDefaults })

  const footer = (
    <>
      <button class="btn" onClick={() => mode === 'filter' ? setFilter([]) : setSort([])}>清除</button>
      <span class="spacer" />
      <button class="btn" onClick={onClose}>取消</button>
      <button class="btn primary" onClick={apply}>套用</button>
    </>
  )

  if (mode === 'sort') {
    return (
      <Modal title="排序" onClose={onClose} footer={footer}>
        {node.type === 'view' && (node.sort?.length ?? 0) > 0 && (
          <label class="checkbox" style={{ marginBottom: '10px' }}>
            <input type="checkbox" checked={useDefaults} onChange={(e) => setUseDefaults(e.currentTarget.checked)} />
            未自訂排序時，使用檢視的預設排序（{node.sort!.map((s) => `${colById.get(s.columnId)?.title ?? s.columnId} ${s.mode === 'ASC' ? '↑' : '↓'}`).join('、')}）
          </label>
        )}
        <SortEditor sort={sort} onChange={setSort} pick={allCols} />
      </Modal>
    )
  }

  return (
    <Modal title="篩選" onClose={onClose} footer={footer}>
      {node.type === 'view' && (node.filter?.length ?? 0) > 0 && (
        <div class="notice">此檢視本身已套用伺服器端篩選；這裡的條件會再進一步篩選，且離線時也可使用。</div>
      )}
      <FilterEditor filter={filter} onChange={setFilter} pick={allCols} all={[...columns, ...META_COLUMNS]} />
    </Modal>
  )
}
