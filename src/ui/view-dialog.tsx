// Create or change a view: title, emoji, description, shown columns (order, and the
// view's read-only / mandatory flags, which the Nextcloud web interface applies), filter
// and sort. Rows of views stay read-only in this app.
import { useEffect, useState } from 'preact/hooks'
import { clientFor } from '../lib/auth'
import { getColumns, getNode, nodeKey } from '../lib/db'
import { createView, deleteView, updateView, type ViewColumnSetting, type ViewDraft } from '../lib/structure'
import type { Account, Column, FilterRule, NodeMeta, SortRule } from '../lib/types'
import { META_COLUMNS } from '../lib/values'
import { Modal } from './modal'
import { FilterEditor, SortEditor } from './query-dialog'
import { openNode } from './store'
import { EmojiField, errorText } from './table-dialogs'
import { usePrefs } from './prefs'

export type ViewDialogMode =
  | { kind: 'new'; table: NodeMeta; prefill?: { filter: FilterRule[][]; sort: SortRule[] } }
  | { kind: 'edit'; view: NodeMeta }

/** Columns a view can use: the table's, when this user can read them; else the view's own. */
async function availableColumns(acc: Account, tableId: number, viewKey?: string): Promise<Column[]> {
  try {
    return await clientFor(acc).tableColumns(tableId)
  } catch {
    const own = await getColumns(viewKey ?? nodeKey(acc.id, 'table', tableId))
    return own?.columns ?? []
  }
}

function draftOf(mode: ViewDialogMode, cols: Column[]): ViewDraft {
  if (mode.kind === 'new') {
    return {
      title: '', emoji: '', description: '',
      columns: cols.map((c) => ({ columnId: c.id, readonly: false, mandatory: false })),
      filter: structuredClone(mode.prefill?.filter ?? []), sort: structuredClone(mode.prefill?.sort ?? []),
    }
  }
  const v = mode.view
  const settings = v.columnSettings?.length
    ? [...v.columnSettings].sort((a, b) => a.order - b.order).map((s) => ({ columnId: s.columnId, readonly: !!s.readonly, mandatory: !!s.mandatory }))
    : (v.columnIds ?? []).map((id) => ({ columnId: id, readonly: false, mandatory: false }))
  return {
    title: v.title, emoji: v.emoji ?? '', description: v.description ?? '',
    columns: settings, filter: structuredClone(v.filter ?? []), sort: structuredClone(v.sort ?? []),
  }
}

export function ViewDialog({ acc, mode: initialMode, onClose }: { acc: Account; mode: ViewDialogMode; onClose: () => void }) {
  const [mode, setMode] = useState(initialMode)
  const [cols, setCols] = useState<Column[] | null>(null)
  const [d, setD] = useState<ViewDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const tableId = mode.kind === 'new' ? mode.table.tableId : mode.view.tableId
  const { allowDelete } = usePrefs()

  useEffect(() => {
    availableColumns(acc, tableId, mode.kind === 'edit' ? mode.view.key : undefined).then((c) => {
      setCols(c)
      setD(draftOf(mode, c))
    })
  }, [])

  const set = (patch: Partial<ViewDraft>) => setD((x) => x && ({ ...x, ...patch }))
  const setCol = (id: number, patch: Partial<ViewColumnSetting>) =>
    set({ columns: d!.columns.map((c) => c.columnId === id ? { ...c, ...patch } : c) })
  const move = (i: number, dir: -1 | 1) => {
    const n = d!.columns.slice(); [n[i], n[i + dir]] = [n[i + dir], n[i]]; set({ columns: n })
  }

  const save = async () => {
    if (!d) return
    if (!d.title.trim()) return setError('請輸入視圖名稱。')
    if (!d.columns.length) return setError('請至少顯示一個欄位。')
    setBusy(true); setError(null)
    try {
      if (mode.kind === 'new') openNode(await createView(acc, mode.table, d))
      else await updateView(acc, mode.view, d)
      onClose()
    } catch (e) {
      const created = (e as { createdKey?: string }).createdKey
      if (created) {
        // the view exists, its settings did not save: continue as an edit of it
        const view = await getNode(created)
        if (view) setMode({ kind: 'edit', view })
        setError(`視圖已建立，但設定未儲存：${errorText(e)}`)
      } else setError(errorText(e))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (mode.kind !== 'edit') return
    setBusy(true); setError(null)
    try {
      await deleteView(acc, mode.view)
      openNode(nodeKey(acc.id, 'table', mode.view.tableId))
      onClose()
    } catch (e) {
      setError(errorText(e)); setBusy(false); setConfirmDelete(false)
    }
  }

  const byId = new Map((cols ?? []).map((c) => [c.id, c]))
  const hidden = (cols ?? []).filter((c) => !d?.columns.some((x) => x.columnId === c.id))
  const pick = [...(cols ?? []), ...META_COLUMNS]

  return (
    <Modal title={mode.kind === 'new' ? '新增視圖' : '視圖設定'} onClose={onClose} footer={
      confirmDelete
        ? <>
            <span class="spacer" />
            <button class="btn" onClick={() => setConfirmDelete(false)} disabled={busy}>返回</button>
            <button class="btn danger-fill" onClick={remove} disabled={busy}>{busy ? '刪除中…' : '刪除視圖'}</button>
          </>
        : <>
            {mode.kind === 'edit' && allowDelete && <button class="btn danger" onClick={() => setConfirmDelete(true)} disabled={busy}>刪除視圖</button>}
            <span class="spacer" />
            <button class="btn" onClick={onClose}>取消</button>
            <button class="btn primary" onClick={save} disabled={busy || !d}>{busy ? '儲存中…' : mode.kind === 'new' ? '建立' : '儲存'}</button>
          </>
    }>
      {error && <div class="notice error" role="alert">{error}</div>}
      {confirmDelete && mode.kind === 'edit' && (
        <div class="notice warn" role="alert">
          刪除視圖「{mode.view.title}」會一併移除它的分享設定，無法復原。表格中的資料不受影響。
        </div>
      )}
      {!d ? <p class="hint">載入欄位中…</p> : (
        <form onSubmit={(e) => { e.preventDefault(); save() }} style={confirmDelete ? { display: 'none' } : undefined}>
          <label class="field">
            <span>名稱</span>
            <input type="text" value={d.title} maxLength={200} required onInput={(e) => set({ title: e.currentTarget.value })} />
          </label>
          <EmojiField value={d.emoji} onChange={(emoji) => set({ emoji })} />
          <label class="field">
            <span>說明（選填）</span>
            <textarea value={d.description} rows={2} onInput={(e) => set({ description: e.currentTarget.value })} />
          </label>

          <section class="settings-section">
            <h3>顯示的欄位</h3>
            <p class="hint">「唯讀」與「必填」只作用於這個視圖，由 Nextcloud 網頁版套用；本 app 中的視圖一律只能檢視。</p>
            <ul class="column-list">
              {d.columns.map((s, i) => (
                <li key={s.columnId}>
                  <input type="checkbox" checked aria-label={`顯示「${byId.get(s.columnId)?.title ?? s.columnId}」`}
                    onChange={() => set({ columns: d.columns.filter((x) => x.columnId !== s.columnId) })} />
                  <span class="order-btns">
                    <button type="button" class="btn icon-only" disabled={i === 0} onClick={() => move(i, -1)} title="上移" aria-label="上移">↑</button>
                    <button type="button" class="btn icon-only" disabled={i === d.columns.length - 1} onClick={() => move(i, 1)} title="下移" aria-label="下移">↓</button>
                  </span>
                  <span class="title">{byId.get(s.columnId)?.title ?? `欄位 ${s.columnId}`}</span>
                  <label class="flag"><input type="checkbox" checked={s.readonly} onChange={(e) => setCol(s.columnId, { readonly: e.currentTarget.checked })} />唯讀</label>
                  <label class="flag"><input type="checkbox" checked={s.mandatory} onChange={(e) => setCol(s.columnId, { mandatory: e.currentTarget.checked })} />必填</label>
                </li>
              ))}
              {hidden.map((c) => (
                <li key={c.id} class="hidden-col">
                  <input type="checkbox" checked={false} aria-label={`顯示「${c.title}」`}
                    onChange={() => set({ columns: [...d.columns, { columnId: c.id, readonly: false, mandatory: false }] })} />
                  <span class="title">{c.title}</span>
                  <span class="type">未顯示</span>
                </li>
              ))}
            </ul>
          </section>

          <section class="settings-section">
            <h3>篩選</h3>
            <p class="hint">由伺服器套用，只有符合條件的列會出現在視圖中。條件可以使用未顯示的欄位。</p>
            {pick.length > 0 && <FilterEditor filter={d.filter} onChange={(filter) => set({ filter })} pick={pick} all={pick} />}
          </section>

          <section class="settings-section">
            <h3>排序</h3>
            {pick.length > 0 && <SortEditor sort={d.sort} onChange={(sort) => set({ sort })} pick={pick} />}
          </section>
        </form>
      )}
    </Modal>
  )
}
