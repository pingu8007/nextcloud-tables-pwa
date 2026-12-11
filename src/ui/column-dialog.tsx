// Create, edit or delete one column of a table. The type is chosen when the column is
// created and cannot be changed afterwards (as in the Tables web interface).
import { useState } from 'preact/hooks'
import {
  COLUMN_KINDS, countUses, createColumn, deleteColumn, savedWidth, updateColumn, WIDTH_MAX, WIDTH_MIN,
  type ColumnDraft, type CreatableKind,
} from '../lib/structure'
import { usePrefs } from './prefs'
import type { Account, Column, NodeMeta, SelectionOption } from '../lib/types'
import { kindOf } from '../lib/values'
import { Modal } from './modal'
import { errorText } from './table-dialogs'

const KIND_LABEL: Record<string, string> = {
  ...Object.fromEntries(COLUMN_KINDS.map((k) => [k.kind, k.label])),
  'text-rich': '格式化文字', usergroup: '使用者/群組', relation: '關聯',
}
const EDITABLE_KINDS = new Set<string>([...COLUMN_KINDS.map((k) => k.kind), 'text-rich'])

const numOrNull = (s: string) => s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s)
const numText = (v: number | null | undefined) => v === null || v === undefined ? '' : String(v)

function parseSelectionDefault(c: Column, kind: string): ColumnDraft['selectionDefault'] {
  const raw = c.selectionDefault as unknown
  if (kind === 'selection-check') return raw === true || raw === 'true'
  if (kind === 'selection-multi') {
    try { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(v) ? v.map(Number) : [] } catch { return [] }
  }
  const n = typeof raw === 'string' && raw !== '' ? parseInt(raw, 10) : typeof raw === 'number' ? raw : NaN
  return Number.isNaN(n) ? null : n
}

function draftFrom(c: Column | null, kind: string): ColumnDraft {
  if (!c) {
    return {
      title: '', description: '', mandatory: false, textDefault: '', textMaxLength: null, textUnique: false,
      numberDefault: null, numberMin: null, numberMax: null, numberDecimals: null, numberPrefix: '', numberSuffix: '',
      selectionOptions: [{ id: 1, label: '' }], selectionDefault: kind === 'selection-multi' ? [] : null, datetimeNow: false,
    }
  }
  const x = c as Column & { textUnique?: boolean }
  return {
    title: c.title, description: c.description ?? '', mandatory: !!c.mandatory,
    textDefault: c.textDefault ?? '', textMaxLength: c.textMaxLength !== null && c.textMaxLength >= 0 ? c.textMaxLength : null,
    textUnique: !!x.textUnique,
    numberDefault: c.numberDefault, numberMin: c.numberMin, numberMax: c.numberMax, numberDecimals: c.numberDecimals,
    numberPrefix: c.numberPrefix ?? '', numberSuffix: c.numberSuffix ?? '',
    selectionOptions: (c.selectionOptions ?? []).filter((o) => !o.deleted).map((o) => ({ id: o.id, label: o.label })),
    selectionDefault: parseSelectionDefault(c, kind),
    datetimeNow: !!c.datetimeDefault,
  }
}

export function ColumnDialog({ acc, node, column, onClose }: {
  acc: Account; node: NodeMeta; column: Column | null; onClose: () => void
}) {
  const isNew = column === null
  const [newKind, setNewKind] = useState<CreatableKind>('text-line')
  const kind = isNew ? newKind : kindOf(column)
  const [d, setD] = useState<ColumnDraft>(() => draftFrom(column, kind))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // a second step that states what will be lost: { message, action }
  const [confirm, setConfirm] = useState<{ message: string; label: string; run: () => Promise<unknown> } | null>(null)
  const set = (patch: Partial<ColumnDraft>) => setD((x) => ({ ...x, ...patch }))
  const initialWidth = column ? savedWidth(column) : null
  const [widthText, setWidthText] = useState(initialWidth === null ? '' : String(initialWidth))
  const prefs = usePrefs()
  const typeEditable = EDITABLE_KINDS.has(kind)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await fn(); onClose() } catch (e) { setError(errorText(e)); setBusy(false); setConfirm(null) }
  }

  const validate = (): string | null => {
    if (!d.title.trim()) return '請輸入欄位名稱。'
    const w = numOrNull(widthText)
    if (widthText.trim() !== '' && (w === null || w < WIDTH_MIN || w > WIDTH_MAX)) return `欄寬須介於 ${WIDTH_MIN} 到 ${WIDTH_MAX} 之間，或留空使用自動欄寬。`
    if (kind === 'number' && d.numberMin !== null && d.numberMax !== null && d.numberMin! > d.numberMax!) return '最小值不可大於最大值。'
    if (kind === 'number-stars' && d.numberDefault !== null && (d.numberDefault! < 0 || d.numberDefault! > 5)) return '星等預設值須介於 0 到 5。'
    if (kind === 'number-progress' && d.numberDefault !== null && (d.numberDefault! < 0 || d.numberDefault! > 100)) return '進度預設值須介於 0 到 100。'
    if ((kind === 'selection' || kind === 'selection-multi')) {
      if (!d.selectionOptions?.length) return '請至少新增一個選項。'
      if (d.selectionOptions.some((o) => !o.label.trim())) return '選項名稱不可空白。'
    }
    return null
  }

  const save = async () => {
    const msg = validate()
    if (msg) return setError(msg)
    const w = numOrNull(widthText)
    const draft: ColumnDraft = {
      ...d, selectionOptions: d.selectionOptions?.map((o) => ({ ...o, label: o.label.trim() })),
      // only sent when changed
      width: w === initialWidth ? undefined : w,
    }
    if (isNew) return run(() => createColumn(acc, node, newKind, draft))
    const removed = (column!.selectionOptions ?? []).map((o) => o.id).filter((id) => !draft.selectionOptions?.some((o) => o.id === id))
    if ((kind === 'selection' || kind === 'selection-multi') && removed.length) {
      setBusy(true)
      const n = await countUses(acc.id, node.tableId, column!.id, removed).catch(() => 0)
      setBusy(false)
      if (n > 0) {
        return setConfirm({
          message: `有 ${n} 列使用了被移除的選項，儲存後這些儲存格會顯示為空白，且無法從本 app 復原。`,
          label: '仍要儲存', run: () => updateColumn(acc, node, column!.id, draft),
        })
      }
    }
    return run(() => updateColumn(acc, node, column!.id, draft))
  }

  const askDelete = async () => {
    setBusy(true)
    const n = await countUses(acc.id, node.tableId, column!.id).catch(() => 0)
    setBusy(false)
    setConfirm({
      message: `刪除欄位「${column!.title}」會一併刪除這一欄的所有資料${n ? `（此裝置上有 ${n} 列有內容）` : ''}，無法復原。`,
      label: '刪除欄位', run: () => deleteColumn(acc, node, column!.id),
    })
  }

  const options = d.selectionOptions ?? []
  const nextOptionId = () => Math.max(0, ...options.map((o) => o.id), ...(column?.selectionOptions ?? []).map((o) => o.id)) + 1
  const setOption = (i: number, o: Partial<SelectionOption>) => set({ selectionOptions: options.map((x, j) => j === i ? { ...x, ...o } : x) })
  const removeOption = (id: number) => {
    const def = d.selectionDefault
    set({
      selectionOptions: options.filter((o) => o.id !== id),
      selectionDefault: Array.isArray(def) ? def.filter((x) => x !== id) : def === id ? null : def,
    })
  }

  return (
    <Modal title={isNew ? '新增欄位' : '欄位設定'} onClose={onClose} footer={
      confirm
        ? <>
            <span class="spacer" />
            <button class="btn" onClick={() => setConfirm(null)} disabled={busy}>返回</button>
            <button class="btn danger-fill" onClick={() => run(confirm.run)} disabled={busy}>{busy ? '處理中…' : confirm.label}</button>
          </>
        : <>
            {!isNew && <button class="btn danger" onClick={askDelete} disabled={busy}>刪除欄位</button>}
            <span class="spacer" />
            <button class="btn" onClick={onClose}>取消</button>
            <button class="btn primary" onClick={save} disabled={busy}>{busy ? '儲存中…' : isNew ? '建立' : '儲存'}</button>
          </>
    }>
      {error && <div class="notice error" role="alert">{error}</div>}
      {confirm && <div class="notice warn" role="alert">{confirm.message}</div>}
      <form onSubmit={(e) => { e.preventDefault(); save() }} style={confirm ? { display: 'none' } : undefined}>
        <label class="field">
          <span>名稱</span>
          <input type="text" value={d.title} maxLength={200} required onInput={(e) => set({ title: e.currentTarget.value })} />
        </label>
        {isNew ? (
          <label class="field">
            <span>類型</span>
            <select value={newKind} onChange={(e) => {
              const k = e.currentTarget.value as CreatableKind
              setNewKind(k)
              set({ selectionDefault: k === 'selection-multi' ? [] : k === 'selection-check' ? false : null })
            }}>
              {COLUMN_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
            <div class="hint">建立後無法變更類型。</div>
          </label>
        ) : (
          <div class="field"><span class="field-label">類型</span>{KIND_LABEL[kind] ?? kind}</div>
        )}
        <label class="field">
          <span>說明（選填）</span>
          <textarea value={d.description} rows={2} onInput={(e) => set({ description: e.currentTarget.value })} />
        </label>
        <label class="checkbox field-check">
          <input type="checkbox" checked={d.mandatory} onChange={(e) => set({ mandatory: e.currentTarget.checked })} />
          必填（只檢查之後新增或修改的列）
        </label>

        {!typeEditable && <div class="notice">這種欄位的其他設定請使用 Nextcloud 網頁版修改。</div>}

        {(kind === 'text-line' || kind === 'text-long' || kind === 'text-rich') && (
          <>
            <label class="field">
              <span>預設值（選填）</span>
              {kind === 'text-line'
                ? <input type="text" value={d.textDefault} onInput={(e) => set({ textDefault: e.currentTarget.value })} />
                : <textarea value={d.textDefault} rows={2} onInput={(e) => set({ textDefault: e.currentTarget.value })} />}
            </label>
            {kind !== 'text-rich' && (
              <label class="field">
                <span>長度上限（選填）</span>
                <input type="number" min={1} step={1} value={numText(d.textMaxLength)} style={{ width: '10em' }}
                  onInput={(e) => set({ textMaxLength: numOrNull(e.currentTarget.value) })} />
              </label>
            )}
            {kind === 'text-line' && (
              <label class="checkbox field-check">
                <input type="checkbox" checked={!!d.textUnique} onChange={(e) => set({ textUnique: e.currentTarget.checked })} />
                不可重複（同一欄不能有相同的值）
              </label>
            )}
          </>
        )}

        {kind === 'text-link' && <div class="hint field">連結欄位預設可輸入網址、檔案與聯絡人（與 Nextcloud 網頁版相同）。</div>}

        {(kind === 'number' || kind === 'number-stars' || kind === 'number-progress') && (
          <div class="field-grid">
            <label class="field">
              <span>預設值（選填）</span>
              <input type="number" value={numText(d.numberDefault)} min={kind === 'number' ? undefined : 0} max={kind === 'number-stars' ? 5 : kind === 'number-progress' ? 100 : undefined}
                onInput={(e) => set({ numberDefault: numOrNull(e.currentTarget.value) })} />
            </label>
            {kind === 'number' && (
              <>
                <label class="field"><span>最小值</span><input type="number" value={numText(d.numberMin)} onInput={(e) => set({ numberMin: numOrNull(e.currentTarget.value) })} /></label>
                <label class="field"><span>最大值</span><input type="number" value={numText(d.numberMax)} onInput={(e) => set({ numberMax: numOrNull(e.currentTarget.value) })} /></label>
                <label class="field"><span>小數位數</span><input type="number" min={0} max={10} step={1} value={numText(d.numberDecimals)} onInput={(e) => set({ numberDecimals: numOrNull(e.currentTarget.value) })} /></label>
                <label class="field"><span>前綴</span><input type="text" value={d.numberPrefix} onInput={(e) => set({ numberPrefix: e.currentTarget.value })} /></label>
                <label class="field"><span>後綴</span><input type="text" value={d.numberSuffix} onInput={(e) => set({ numberSuffix: e.currentTarget.value })} /></label>
              </>
            )}
          </div>
        )}

        {(kind === 'selection' || kind === 'selection-multi') && (
          <fieldset class="field">
            <legend>選項</legend>
            {options.map((o, i) => (
              <div class="option-row" key={o.id}>
                {kind === 'selection'
                  ? <input type="radio" name="sel-default" title="預設值" aria-label={`${o.label || '此選項'}設為預設值`} checked={d.selectionDefault === o.id}
                      onClick={() => set({ selectionDefault: d.selectionDefault === o.id ? null : o.id })} />
                  : <input type="checkbox" title="預設值" aria-label={`${o.label || '此選項'}設為預設值`} checked={Array.isArray(d.selectionDefault) && d.selectionDefault.includes(o.id)}
                      onChange={(e) => {
                        const cur = Array.isArray(d.selectionDefault) ? d.selectionDefault : []
                        set({ selectionDefault: e.currentTarget.checked ? [...cur, o.id] : cur.filter((x) => x !== o.id) })
                      }} />}
                <input type="text" value={o.label} placeholder="選項名稱" aria-label="選項名稱" onInput={(e) => setOption(i, { label: e.currentTarget.value })} />
                <button type="button" class="btn icon-only" onClick={() => removeOption(o.id)} aria-label="移除選項" title="移除選項">✕</button>
              </div>
            ))}
            <button type="button" class="btn" onClick={() => set({ selectionOptions: [...options, { id: nextOptionId(), label: '' }] })}>新增選項</button>
            <div class="hint">左側的{kind === 'selection' ? '圓點' : '方框'}設定新增列時的預設值。</div>
          </fieldset>
        )}

        {kind === 'selection-check' && (
          <label class="checkbox field-check">
            <input type="checkbox" checked={d.selectionDefault === true} onChange={(e) => set({ selectionDefault: e.currentTarget.checked })} />
            新增列時預設為已勾選
          </label>
        )}

        {(kind === 'datetime' || kind === 'datetime-date' || kind === 'datetime-time') && (
          <label class="checkbox field-check">
            <input type="checkbox" checked={!!d.datetimeNow} onChange={(e) => set({ datetimeNow: e.currentTarget.checked })} />
            新增列時預設為{kind === 'datetime-date' ? '今天' : '現在'}
          </label>
        )}

        <div class="field">
          <label for="col-width" class="field-label">欄寬（px，選填）</label>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input id="col-width" type="number" min={WIDTH_MIN} max={WIDTH_MAX} step={1} placeholder="自動" value={widthText}
              style={{ width: '8em' }} onInput={(e) => setWidthText(e.currentTarget.value)} />
            {widthText !== '' && <button type="button" class="btn" onClick={() => setWidthText('')}>還原為自動欄寬</button>}
          </div>
          <div class="hint">
            留空時依內容自動調整。欄寬存在伺服器上，與 Nextcloud 網頁版共用。
            {prefs.forceAutoWidth && '此裝置目前設定為一律使用自動欄寬，所以這裡的設定不會在此裝置上生效。'}
          </div>
        </div>

        {typeEditable && <p class="hint">預設值只套用到之後新增的列，不會填入既有的列。</p>}
      </form>
    </Modal>
  )
}
