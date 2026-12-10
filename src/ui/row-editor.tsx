import { useState } from 'preact/hooks'
import { NetworkError } from '../lib/api'
import { createRow, deleteRow, updateRow } from '../lib/edit'
import { describeError } from '../lib/sync'
import type { Account, CellValue, Column, NodeMeta, ViewRow } from '../lib/types'
import {
  checkValue, defaultValue, display, kindOf, normalizeLocal, sameValue, validate,
} from '../lib/values'
import { Modal } from './modal'
import { readOnlyReasons } from './read-only'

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

export function RowEditor({ acc, node, columns, row, canUpdate, canDelete, online, unreachable = false, onClose }: {
  acc: Account
  node: NodeMeta
  columns: Column[]
  row: ViewRow | null
  canUpdate: boolean
  canDelete: boolean
  online: boolean
  /** the last sync could not reach the server */
  unreachable?: boolean
  onClose: () => void
}) {
  const isNew = row === null
  const connected = online && !unreachable
  const [values, setValues] = useState<Record<number, CellValue>>(() => {
    const v: Record<number, CellValue> = {}
    for (const c of columns) v[c.id] = isNew ? defaultValue(c) : row!.cells[c.id] ?? null
    return v
  })
  const [errors, setErrors] = useState<Record<number, string | null>>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState('')

  const readonlyOf = (c: Column) =>
    READONLY_KINDS.has(kindOf(c)) || !!c.viewColumnInformation?.readonly ||
    !!node.columnSettings?.find((s) => s.columnId === c.id)?.readonly || (!isNew && !canUpdate) || !connected

  /** Edits go to the server right away; on failure the dialog stays open with the input intact. */
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setSaveError('')
    try {
      await fn()
      onClose()
    } catch (e) {
      setSaveError(e instanceof NetworkError ? '無法連線到伺服器，變更未儲存。' : `儲存失敗：${describeError(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const save = () => {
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
      return run(() => createRow(acc, node, columns, cells))
    }
    const changed: Record<number, CellValue> = {}
    for (const c of columns) {
      if (readonlyOf(c)) continue
      const v = normalizeLocal(c, values[c.id])
      if (!sameValue(v, row!.cells[c.id])) changed[c.id] = v
    }
    if (Object.keys(changed).length === 0) return onClose()
    return run(() => updateRow(acc, node, columns, row!.id, changed))
  }

  const editable = (isNew || canUpdate) && connected

  return (
    <Modal title={isNew ? '新增列' : `編輯列 #${row!.id}`} onClose={onClose} footer={
      <>
        {!isNew && canDelete && connected && (confirmDelete
          ? <><span class="error-text">確定刪除？</span><button class="btn danger" disabled={busy} onClick={() => run(() => deleteRow(acc, node, row!.id))}>刪除</button><button class="btn" onClick={() => setConfirmDelete(false)}>取消</button></>
          : <button class="btn danger" onClick={() => setConfirmDelete(true)}>刪除</button>)}
        <span class="spacer" />
        <button class="btn" onClick={onClose}>{editable ? '取消' : '關閉'}</button>
        {editable && <button class="btn primary" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</button>}
      </>
    }>
      {saveError && <div class="notice error" role="alert">{saveError}</div>}
      {!editable && (readOnlyReasons(node, online, unreachable)[0] ? readOnlyReasons(node, online, unreachable) : ['你對這個表格沒有修改權限，只能檢視。'])
        .map((r) => <div class="notice" key={r}>{r}</div>)}
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        {columns.map((c) => (
          <Field key={c.id} c={c} value={values[c.id]} readonly={readonlyOf(c)} error={errors[c.id] ?? null}
            onChange={(v) => setValues((x) => ({ ...x, [c.id]: v }))} />
        ))}
        {!isNew && row && (
          <div class="hint">建立：{row.createdBy}，{row.createdAt}　最後編輯：{row.lastEditBy}，{row.lastEditAt}</div>
        )}
      </form>
    </Modal>
  )
}
