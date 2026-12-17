import { useEffect, useRef, useState } from 'preact/hooks'
import { NetworkError } from '../lib/api'
import { createRow, deleteRow, updateRow } from '../lib/edit'
import { EMPTY_MEMORY, loadEntryMemory, saveEntryMemory, type EntryMemory } from '../lib/entry-memory'
import { describeError } from '../lib/sync'
import type { Account, CellValue, Column, NodeMeta, ViewRow } from '../lib/types'
import {
  checkValue, defaultValue, display, formatServerTime, isEmpty, kindOf, linkParts, makeLink, normalizeLocal, safeHref, sameValue, validate,
} from '../lib/values'
import { Markdown } from './markdown'
import { Modal } from './modal'
import { readOnlyReasons } from './read-only'

const READONLY_KINDS = new Set(['usergroup', 'relation', 'unknown'])

function Field({ c, value, readonly, error, onChange, remember }: {
  c: Column; value: CellValue; readonly: boolean; error: string | null; onChange: (v: CellValue) => void
  /** "再做一筆": a box to keep this field's value for the next row */
  remember?: { on: boolean; toggle: (on: boolean) => void }
}) {
  const k = kindOf(c)
  const id = `f${c.id}`
  // rich text: formatted unless being edited (an empty field opens for editing)
  const [richEditing, setRichEditing] = useState(() => !value)
  let input
  if (k === 'text-rich' && (readonly || (!richEditing && !isEmpty(value)))) {
    input = (
      <div class="rich-view">
        {value ? <Markdown source={String(value)} /> : <span class="hint">—</span>}
        {!readonly && <button type="button" class="btn rich-toggle" onClick={() => setRichEditing(true)}>編輯</button>}
      </div>
    )
  } else if (k === 'text-rich') {
    input = (
      <div class="rich-edit">
        <textarea id={id} value={String(value ?? '')} rows={6} onInput={(e) => onChange(e.currentTarget.value)} />
        <div class="hint">以 Markdown 格式編輯，例如 **粗體**、- 清單、[連結](https://…)。
          <button type="button" class="btn rich-toggle" onClick={() => setRichEditing(false)}>預覽</button></div>
      </div>
    )
  } else if (readonly) {
    input = <div class="hint" style={{ minHeight: '36px', display: 'flex', alignItems: 'center' }}>{display(c, value) || '—'}</div>
  } else switch (k) {
    case 'text-long':
      input = <textarea id={id} value={String(value ?? '')} onInput={(e) => onChange(e.currentTarget.value)} />
      break
    case 'text-link':
      input = <LinkField id={id} value={value} onChange={onChange} />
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
        <label class="checkbox"><input id={id} type="checkbox" checked={checkValue(value)} onChange={(e) => onChange(e.currentTarget.checked ? 'true' : 'false')} />{remember ? '已勾選' : c.title}</label>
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
  // "remember" controls are styled apart from the data (.mem-chip), so they are not mistaken for it
  const keep = remember && (
    <label class={`mem-chip${remember.on ? ' on' : ''}`} title="記住這一欄的值，填入下一筆">
      <input type="checkbox" class="remember" checked={remember.on} onChange={(e) => remember.toggle(e.currentTarget.checked)}
        aria-label={`記住「${c.title}」的值，填入下一筆`} />
      記住
    </label>
  )
  // a check column shows its title next to its own box, unless the remember box needs the title row
  const inlineTitle = k === 'selection-check' && !readonly && !remember
  return (
    <div class="field" style={{ marginBottom: '14px' }}>
      {!inlineTitle && <div class="field-head">{keep}<label for={id} style={{ display: 'block', fontWeight: 600, marginBottom: '4px' }}>{c.title}{c.mandatory ? ' *' : ''}</label></div>}
      {input}
      {c.description && <div class="hint">{c.description}</div>}
      {error && <div class="error-text">{error}</div>}
    </div>
  )
}

export function RowEditor({ acc, node, columns, row, template = null, onDuplicate, canUpdate, canDelete, online, unreachable = false, onClose }: {
  acc: Account
  node: NodeMeta
  columns: Column[]
  row: ViewRow | null
  /** new row only: start from this row's values ("複製為新列") */
  template?: ViewRow | null
  /** existing row: offer to copy it into a new row; undefined when rows cannot be added */
  onDuplicate?: (r: ViewRow) => void
  canUpdate: boolean
  canDelete: boolean
  online: boolean
  /** the last sync could not reach the server */
  unreachable?: boolean
  onClose: () => void
}) {
  const isNew = row === null
  const connected = online && !unreachable
  const blank = (mem: EntryMemory) => {
    const v: Record<number, CellValue> = {}
    for (const c of columns) v[c.id] = mem.fields.includes(c.id) && c.id in mem.values ? mem.values[c.id] : defaultValue(c)
    return v
  }
  const [values, setValues] = useState<Record<number, CellValue>>(() => {
    const v: Record<number, CellValue> = {}
    for (const c of columns) v[c.id] = !isNew ? row!.cells[c.id] ?? null : template ? template.cells[c.id] ?? null : defaultValue(c)
    return v
  })
  // "再做一筆" (new rows only): kept per table or view, see entry-memory.ts
  const [mem, setMem] = useState<EntryMemory>(EMPTY_MEMORY)
  const [added, setAdded] = useState(0)
  const touched = useRef(new Set<number>())
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!isNew) return
    loadEntryMemory(node.key).then((m) => {
      setMem(m)
      // fill remembered values into fields the user has not typed into yet
      if (m.again && !template) {
        const b = blank(m)
        setValues((x) => Object.fromEntries(Object.entries(x).map(([id, v]) => [id, touched.current.has(Number(id)) ? v : b[Number(id)]])))
      }
    })
  }, [])
  const updateMem = (m: EntryMemory) => {
    setMem(m)
    saveEntryMemory(node.key, m).catch(() => {})
  }
  const [errors, setErrors] = useState<Record<number, string | null>>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState('')

  const readonlyOf = (c: Column) =>
    READONLY_KINDS.has(kindOf(c)) || !!c.viewColumnInformation?.readonly ||
    !!node.columnSettings?.find((s) => s.columnId === c.id)?.readonly || (!isNew && !canUpdate) || !connected

  /** Edits go to the server right away; on failure the dialog stays open with the input intact. */
  const run = async (fn: () => Promise<unknown>, after: () => void = onClose) => {
    setBusy(true)
    setSaveError('')
    try {
      await fn()
      after()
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
      if (!mem.again) return run(() => createRow(acc, node, columns, cells))
      // add another: remember the checked fields, then start a fresh row
      return run(() => createRow(acc, node, columns, cells), () => {
        const next: EntryMemory = { ...mem, values: { ...mem.values } }
        for (const id of mem.fields) if (id in cells) next.values[id] = cells[id]
        updateMem(next)
        touched.current.clear()
        setValues(blank(next))
        setErrors({})
        setAdded((n) => n + 1)
        requestAnimationFrame(() => {
          formRef.current?.closest('.modal')?.querySelector('.modal-body')?.scrollTo({ top: 0 })
          formRef.current?.querySelector<HTMLElement>('input:not(.remember), textarea, select, .stars-input button')?.focus()
        })
      })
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
    <Modal title={isNew ? (template ? `新增列（複製自 #${template.id}）` : '新增列') : `編輯列 #${row!.id}`} onClose={onClose} footer={
      <>
        {isNew && editable && (
          <label class={`mem-chip again${mem.again ? ' on' : ''}`} title="儲存後保留對話框，繼續新增下一筆">
            <input type="checkbox" checked={mem.again}
              onChange={(e) => updateMem(e.currentTarget.checked ? { again: true, fields: [], values: {} } : EMPTY_MEMORY)} />
            再做一筆
          </label>
        )}
        {!isNew && canDelete && connected && (confirmDelete
          ? <><span class="error-text">確定刪除？</span><button class="btn danger" disabled={busy} onClick={() => run(() => deleteRow(acc, node, row!.id))}>刪除</button><button class="btn" onClick={() => setConfirmDelete(false)}>取消</button></>
          : <button class="btn danger" onClick={() => setConfirmDelete(true)}>刪除</button>)}
        {!isNew && onDuplicate && connected && !confirmDelete && (
          <button class="btn" onClick={() => onDuplicate(row!)} title="以這一列的內容開啟新增畫面">複製為新列</button>
        )}
        <span class="spacer" />
        <button class="btn" onClick={onClose}>{editable ? '取消' : '關閉'}</button>
        {editable && <button class="btn primary" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</button>}
      </>
    }>
      {saveError && <div class="notice error" role="alert">{saveError}</div>}
      {isNew && added > 0 && !saveError && <div class="notice" role="status">已新增 {added} 筆，可以繼續輸入下一筆。</div>}
      {isNew && mem.again && editable && <div class="hint" style={{ marginBottom: '10px' }}>勾選欄位名稱前的「記住」，該欄最後輸入的值會自動填入下一筆。</div>}
      {!editable && (readOnlyReasons(node, online, unreachable)[0] ? readOnlyReasons(node, online, unreachable) : ['你對這個表格沒有修改權限，只能檢視。'])
        .map((r) => <div class="notice" key={r}>{r}</div>)}
      <form ref={formRef} noValidate onSubmit={(e) => { e.preventDefault(); save() }}>
        {columns.map((c) => (
          <Field key={c.id} c={c} value={values[c.id]} readonly={readonlyOf(c)} error={errors[c.id] ?? null}
            onChange={(v) => { touched.current.add(c.id); setValues((x) => ({ ...x, [c.id]: v })) }}
            remember={isNew && mem.again && !readonlyOf(c) ? {
              on: mem.fields.includes(c.id),
              // unchecking forgets the value
              toggle: (on) => updateMem(on
                ? { ...mem, fields: [...mem.fields, c.id] }
                : { ...mem, fields: mem.fields.filter((x) => x !== c.id), values: Object.fromEntries(Object.entries(mem.values).filter(([id]) => Number(id) !== c.id)) }),
            } : undefined} />
        ))}
        {!isNew && row && (
          <div class="hint">建立：{row.createdBy}，{formatServerTime(row.createdAt)}　最後編輯：{row.lastEditBy}，{formatServerTime(row.lastEditAt)}</div>
        )}
      </form>
    </Modal>
  )
}

/**
 * A link cell: address and optional text, kept as the JSON Tables stores. Links made by the
 * web interface's file or contact picker are shown as they are; they can only be removed here.
 */
function LinkField({ id, value, onChange }: { id: string; value: CellValue; onChange: (v: CellValue) => void }) {
  const p = linkParts(value)
  // what the user typed, even if it is not a valid URL yet; the title is empty while it equals the URL
  const [url, setUrl] = useState(p.url)
  const [title, setTitle] = useState(p.title === p.url ? '' : p.title)
  const emitted = useRef<CellValue>(value)
  // the value changed from outside (another "再做一筆" row, a reset): show it
  useEffect(() => {
    if (sameValue(value, emitted.current)) return
    emitted.current = value
    setUrl(p.url); setTitle(p.title === p.url ? '' : p.title)
  }, [value])
  if (!isEmpty(value) && p.providerId !== 'url') {
    const href = safeHref(p.url)
    return (
      <div class="link-other">
        {href ? <a href={href} target="_blank" rel="noopener noreferrer">{p.title}</a> : <span>{p.title}</span>}
        <button type="button" class="btn" onClick={() => onChange(null)}>移除</button>
        <p class="hint">這是在 Nextcloud 網頁版選取的{p.providerId === 'files' ? '檔案' : p.providerId === 'contacts' ? '聯絡人' : ''}連結，只能在網頁版變更。</p>
      </div>
    )
  }
  const set = (u: string, t: string) => {
    setUrl(u); setTitle(t)
    const v = makeLink(u, t)
    emitted.current = v
    onChange(v)
  }
  return (
    <div class="link-field">
      <input id={id} type="url" inputMode="url" placeholder="https://" value={url} autocapitalize="off" spellcheck={false}
        onInput={(e) => set(e.currentTarget.value, title)} />
      <input type="text" placeholder="顯示文字（選填）" aria-label="顯示文字" value={title}
        onInput={(e) => set(url, e.currentTarget.value)} />
    </div>
  )
}
