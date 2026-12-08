import { useEffect, useState } from 'preact/hooks'
import { get, getOpsForTable, rowKey } from '../lib/db'
import { discardOp, enqueueCreate, enqueueDelete, enqueueUpdate, resolveConflict, retryOp } from '../lib/outbox'
import type { Account, CellValue, Column, NodeMeta, Op, StoredRow, UpdateOp, ViewRow } from '../lib/types'
import {
  checkValue, defaultValue, display, kindOf, normalizeLocal, sameValue, validate,
} from '../lib/values'
import { Modal } from './modal'

const READONLY_KINDS = new Set(['usergroup', 'relation', 'unknown'])

function Field({ c, value, readonly, error, onChange }: {
  c: Column; value: CellValue; readonly: boolean; error: string | null; onChange: (v: CellValue) => void
}) {
  const k = kindOf(c)
  const id = `f${c.id}`
  let input
  if (readonly) {
    input = <div class="hint" style={{ minHeight: '36px', display: 'flex', alignItems: 'center' }}>{display(c, value) || '—'}</div>
  } else switch (k) {
    case 'text-long': case 'text-rich':
      input = <textarea id={id} value={String(value ?? '')} onInput={(e) => onChange(e.currentTarget.value)} />
      break
    case 'text-link':
      input = <input id={id} type="text" inputMode="url" value={String(value ?? '')} onInput={(e) => onChange(e.currentTarget.value)} />
      break
    case 'number':
      input = (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {c.numberPrefix && <span>{c.numberPrefix}</span>}
          <input id={id} type="number" step={c.numberDecimals ? String(10 ** -c.numberDecimals) : 'any'}
            min={c.numberMin ?? undefined} max={c.numberMax ?? undefined}
            value={value === null || value === undefined ? '' : String(value)} onInput={(e) => onChange(e.currentTarget.value === '' ? null : e.currentTarget.value)} />
          {c.numberSuffix && <span>{c.numberSuffix}</span>}
        </div>
      )
      break
    case 'number-progress':
      input = (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <input id={id} type="range" min={0} max={100} value={Number(value) || 0} style={{ flex: 1 }}
            onInput={(e) => onChange(Number(e.currentTarget.value))} />
          <span style={{ width: '48px', textAlign: 'right' }}>{Number(value) || 0}%</span>
        </div>
      )
      break
    case 'number-stars': {
      const n = Number(value) || 0
      input = (
        <div class="stars-input" role="radiogroup">
          {[1, 2, 3, 4, 5].map((s) => (
            <button key={s} type="button" role="radio" aria-checked={n === s} aria-label={`${s} 星`}
              onClick={() => onChange(n === s ? 0 : s)}>{s <= n ? '★' : '☆'}</button>
          ))}
        </div>
      )
      break
    }
    case 'selection':
      input = (
        <select id={id} value={value === null || value === undefined ? '' : String(value)}
          onChange={(e) => onChange(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}>
          <option value="">—</option>
          {(c.selectionOptions ?? []).filter((o) => !o.deleted || o.id === Number(value)).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )
      break
    case 'selection-multi': {
      const sel = Array.isArray(value) ? (value as number[]).map(Number) : []
      input = (
        <div class="multi">
          {(c.selectionOptions ?? []).filter((o) => !o.deleted || sel.includes(o.id)).map((o) => {
            const on = sel.includes(o.id)
            return (
              <label key={o.id} class={on ? 'on' : ''}>
                <input type="checkbox" checked={on} onChange={() => onChange(on ? sel.filter((x) => x !== o.id) : [...sel, o.id].sort((a, b) => a - b))} />
                {o.label}
              </label>
            )
          })}
        </div>
      )
      break
    }
    case 'selection-check':
      input = (
        <label class="checkbox"><input id={id} type="checkbox" checked={checkValue(value)} onChange={(e) => onChange(e.currentTarget.checked ? 'true' : 'false')} />{c.title}</label>
      )
      break
    case 'datetime':
      input = <input id={id} type="datetime-local" value={String(value ?? '').replace(' ', 'T').slice(0, 16)}
        onInput={(e) => onChange(e.currentTarget.value.replace('T', ' '))} />
      break
    case 'datetime-date':
      input = <input id={id} type="date" value={String(value ?? '').slice(0, 10)} onInput={(e) => onChange(e.currentTarget.value)} />
      break
    case 'datetime-time':
      input = <input id={id} type="time" value={String(value ?? '').slice(0, 5)} onInput={(e) => onChange(e.currentTarget.value)} />
      break
    default:
      input = <input id={id} type="text" value={String(value ?? '')} maxLength={c.textMaxLength && c.textMaxLength > 0 ? c.textMaxLength : undefined}
        onInput={(e) => onChange(e.currentTarget.value)} />
  }
  return (
    <div class="field" style={{ marginBottom: '14px' }}>
      {k !== 'selection-check' || readonly ? <label for={id} style={{ display: 'block', fontWeight: 600, marginBottom: '4px' }}>{c.title}{c.mandatory ? ' *' : ''}</label> : null}
      {input}
      {c.description && <div class="hint">{c.description}</div>}
      {error && <div class="error-text">{error}</div>}
    </div>
  )
}

export function RowEditor({ acc, node, columns, row, canUpdate, canDelete, onClose }: {
  acc: Account
  node: NodeMeta
  columns: Column[]
  row: ViewRow | null
  canUpdate: boolean
  canDelete: boolean
  onClose: () => void
}) {
  const isNew = row === null
  const [values, setValues] = useState<Record<number, CellValue>>(() => {
    const v: Record<number, CellValue> = {}
    for (const c of columns) v[c.id] = isNew ? defaultValue(c) : row!.cells[c.id] ?? null
    return v
  })
  const [errors, setErrors] = useState<Record<number, string | null>>({})
  const [op, setOp] = useState<Op | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const viewId = node.type === 'view' ? node.id : undefined

  useEffect(() => {
    if (!row?.pending) return
    getOpsForTable(acc.id, node.tableId).then((ops) => setOp(ops.find((o) => o.rowId === row.id && (o.status === 'conflict' || o.status === 'failed')) ?? null))
  }, [row?.id])

  const readonlyOf = (c: Column) =>
    READONLY_KINDS.has(kindOf(c)) || !!c.viewColumnInformation?.readonly ||
    !!node.columnSettings?.find((s) => s.columnId === c.id)?.readonly || (!isNew && !canUpdate)

  const save = async () => {
    const errs: Record<number, string | null> = {}
    let bad = false
    for (const c of columns) {
      if (readonlyOf(c)) continue
      const mandatory = c.mandatory || node.columnSettings?.find((s) => s.columnId === c.id)?.mandatory
      const e = validate({ ...c, mandatory: !!mandatory }, values[c.id])
      errs[c.id] = e
      if (e) bad = true
    }
    setErrors(errs)
    if (bad) return
    if (isNew) {
      const cells: Record<number, CellValue> = {}
      for (const c of columns) if (!readonlyOf(c)) cells[c.id] = normalizeLocal(c, values[c.id])
      await enqueueCreate(acc.id, node.tableId, viewId, cells)
    } else {
      const changed: Record<number, CellValue> = {}
      for (const c of columns) {
        if (readonlyOf(c)) continue
        const v = normalizeLocal(c, values[c.id])
        if (!sameValue(v, row!.cells[c.id])) changed[c.id] = v
      }
      if (Object.keys(changed).length) {
        const server = row!.id > 0 ? await get<StoredRow>('rows', rowKey(acc.id, node.tableId, row!.id)) ?? null : null
        await enqueueUpdate(acc.id, node.tableId, viewId, row!.id, changed, server)
      }
    }
    onClose()
  }

  const doDelete = async () => {
    await enqueueDelete(acc.id, node.tableId, viewId, row!.id)
    onClose()
  }

  const conflict = op?.kind === 'update' && op.status === 'conflict' ? op as UpdateOp : null
  const editable = isNew || canUpdate

  return (
    <Modal title={isNew ? '新增列' : `編輯列${row!.id > 0 ? ` #${row!.id}` : '（尚未上傳）'}`} onClose={onClose} footer={
      <>
        {!isNew && canDelete && (confirmDelete
          ? <><span class="error-text">確定刪除？</span><button class="btn danger" onClick={doDelete}>刪除</button><button class="btn" onClick={() => setConfirmDelete(false)}>取消</button></>
          : <button class="btn danger" onClick={() => setConfirmDelete(true)}>刪除</button>)}
        <span class="spacer" />
        <button class="btn" onClick={onClose}>{editable ? '取消' : '關閉'}</button>
        {editable && <button class="btn primary" onClick={save}>儲存</button>}
      </>
    }>
      {conflict && (
        <div class="notice error">
          <strong>同步衝突</strong>：{conflict.error}
          {conflict.server && (
            <ul style={{ margin: '6px 0', paddingLeft: '20px' }}>
              {Object.keys(conflict.cells).map((k) => {
                const c = columns.find((x) => x.id === Number(k))
                if (!c) return null
                return <li key={k}>{c.title}：伺服器「{display(c, conflict.server!.cells[c.id]) || '空白'}」／我的「{display(c, conflict.cells[c.id]) || '空白'}」</li>
              })}
            </ul>
          )}
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            {conflict.server ? (
              <>
                <button class="btn" onClick={async () => { await resolveConflict(conflict, 'mine'); onClose() }}>保留我的修改</button>
                <button class="btn" onClick={async () => { await resolveConflict(conflict, 'server'); onClose() }}>使用伺服器版本</button>
              </>
            ) : (
              <>
                <button class="btn" onClick={async () => {
                  const cells: Record<number, CellValue> = {}
                  for (const c of columns) if (!readonlyOf(c)) cells[c.id] = normalizeLocal(c, values[c.id])
                  await discardOp(conflict.seq!, conflict.acc, conflict.tableId)
                  await enqueueCreate(acc.id, node.tableId, viewId, cells)
                  onClose()
                }}>以目前內容重新建立</button>
                <button class="btn" onClick={async () => { await discardOp(conflict.seq!, conflict.acc, conflict.tableId); onClose() }}>接受刪除</button>
              </>
            )}
          </div>
        </div>
      )}
      {op && op.status === 'failed' && (
        <div class="notice error">
          <strong>上傳失敗</strong>：{op.error}
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <button class="btn" onClick={async () => { await retryOp(op); onClose() }}>重試</button>
            <button class="btn" onClick={async () => { await discardOp(op.seq!, op.acc, op.tableId); onClose() }}>捨棄此變更</button>
          </div>
        </div>
      )}
      {!isNew && !canUpdate && <div class="notice">你對此{node.type === 'view' ? '檢視' : '表格'}沒有編輯權限。</div>}
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        {columns.map((c) => (
          <Field key={c.id} c={c} value={values[c.id]} readonly={readonlyOf(c)} error={errors[c.id] ?? null}
            onChange={(v) => setValues((x) => ({ ...x, [c.id]: v }))} />
        ))}
        {!isNew && row && row.id > 0 && (
          <div class="hint">建立：{row.createdBy}，{row.createdAt}　最後編輯：{row.lastEditBy}，{row.lastEditAt}</div>
        )}
      </form>
    </Modal>
  )
}
