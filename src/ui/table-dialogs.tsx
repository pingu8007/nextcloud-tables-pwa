// Dialogs for creating a table and changing its title, emoji and archive state.
import { useState } from 'preact/hooks'
import { NetworkError } from '../lib/api'
import { createTable, deleteTable, ocsUsable, TABLE_TEMPLATES, updateTable, updateTableV2 } from '../lib/structure'
import { usePrefs } from './prefs'
import { openNode } from './store'
import { describeError } from '../lib/sync'
import type { Account, Column, NodeMeta } from '../lib/types'
import { kindOf } from '../lib/values'
import { COLUMN_KINDS } from '../lib/structure'
import { Modal } from './modal'

const QUICK_EMOJI = ['📋', '✅', '📊', '📅', '💼', '🏠', '📚', '🛒', '💡', '🎯', '🔧', '📝', '🧾', '⭐', '🎵', '🏝']
const TITLE_MAX = 200 // Tables' Title value object

export const errorText = (e: unknown) => e instanceof NetworkError ? '無法連線到伺服器，未儲存。' : `儲存失敗：${describeError(e)}`

export function EmojiField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label class="field">
      <span>圖示（emoji，選填）</span>
      <input type="text" value={value} maxLength={16} style={{ width: '6em' }} onInput={(e) => onChange(e.currentTarget.value)} />
      <div class="emoji-picks" role="group" aria-label="常用圖示">
        {QUICK_EMOJI.map((e) => (
          <button type="button" key={e} class={`emoji-pick${value === e ? ' active' : ''}`} onClick={() => onChange(value === e ? '' : e)} aria-pressed={value === e}>{e}</button>
        ))}
      </div>
    </label>
  )
}

export function NewTableDialog({ acc, onCreated, onClose }: { acc: Account; onCreated: (key: string) => void; onClose: () => void }) {
  const [template, setTemplate] = useState('custom')
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pick = (name: string) => {
    const prev = TABLE_TEMPLATES.find((t) => t.name === template)!
    const next = TABLE_TEMPLATES.find((t) => t.name === name)!
    // follow the template while the user has not typed their own title or emoji
    if (!title || title === (prev.name === 'custom' ? '' : prev.label)) setTitle(next.name === 'custom' ? '' : next.label)
    if (!emoji || emoji === prev.emoji) setEmoji(next.emoji)
    setTemplate(name)
  }

  const save = async () => {
    if (!title.trim()) return setError('請輸入表格名稱。')
    setBusy(true); setError(null)
    try {
      onCreated(await createTable(acc, title, emoji, template))
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="新增表格" onClose={onClose} footer={
      <>
        <span class="spacer" />
        <button class="btn" onClick={onClose}>取消</button>
        <button class="btn primary" onClick={save} disabled={busy}>{busy ? '建立中…' : '建立'}</button>
      </>
    }>
      {error && <div class="notice error" role="alert">{error}</div>}
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <fieldset class="field">
          <legend>範本</legend>
          <div class="template-picks">
            {TABLE_TEMPLATES.map((t) => (
              <label key={t.name} class={`template-pick${template === t.name ? ' active' : ''}`}>
                <input type="radio" name="template" value={t.name} checked={template === t.name} onChange={() => pick(t.name)} />
                <span class="emoji">{t.emoji || '➕'}</span>{t.label}
              </label>
            ))}
          </div>
          {template !== 'custom' && <div class="hint">範本的欄位與範例資料由伺服器建立，欄位名稱會使用伺服器的語言。</div>}
        </fieldset>
        <label class="field">
          <span>名稱</span>
          <input type="text" value={title} maxLength={TITLE_MAX} required onInput={(e) => setTitle(e.currentTarget.value)} />
        </label>
        <EmojiField value={emoji} onChange={setEmoji} />
      </form>
    </Modal>
  )
}

const TYPE_LABEL: Record<string, string> = {
  ...Object.fromEntries(COLUMN_KINDS.map((k) => [k.kind, k.label])),
  'text-rich': '格式化文字', usergroup: '使用者/群組', relation: '關聯',
}

export function TableSettingsDialog({ acc, node, columns, onEditColumn, onNewView, hasQuery, onClose }: {
  acc: Account; node: NodeMeta; columns: Column[]
  /** open the column dialog: a column id, or 'new' */
  onEditColumn: (id: number | 'new') => void
  /** open the new-view dialog; `fromQuery`: start from the current filter and sort */
  onNewView: (fromQuery: boolean) => void
  /** whether a filter or sort is applied now */
  hasQuery: boolean
  onClose: () => void
}) {
  const [title, setTitle] = useState(node.title)
  const [emoji, setEmoji] = useState(node.emoji ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [description, setDescription] = useState(node.description ?? '')
  const { allowDelete } = usePrefs()
  const [deleteName, setDeleteName] = useState<string | null>(null)
  const v2 = ocsUsable(acc)

  const move = (i: number, dir: -1 | 1) => {
    const ids = columns.map((c) => c.id)
    const j = i + dir
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    return run({}, false, () => updateTableV2(acc, node, { columnOrder: ids }))
  }

  const run = async (patch: Parameters<typeof updateTable>[2], close: boolean, extra?: () => Promise<void>) => {
    setBusy(true); setError(null)
    try {
      if (Object.keys(patch).length) await updateTable(acc, node, patch)
      if (extra) await extra()
      if (close) onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      setConfirmArchive(false)
    }
  }
  const save = () => {
    if (!title.trim()) return setError('請輸入表格名稱。')
    const descChanged = v2 && description !== (node.description ?? '')
    const basicChanged = title.trim() !== node.title || emoji.trim() !== (node.emoji ?? '')
    if (!basicChanged && !descChanged) return onClose()
    return run(basicChanged ? { title, emoji } : {}, true, descChanged ? () => updateTableV2(acc, node, { description }) : undefined)
  }

  return (
    <Modal title="表格設定" onClose={onClose} footer={
      <>
        <span class="spacer" />
        <button class="btn" onClick={onClose}>取消</button>
        <button class="btn primary" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</button>
      </>
    }>
      {error && <div class="notice error" role="alert">{error}</div>}
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <label class="field">
          <span>名稱</span>
          <input type="text" value={title} maxLength={TITLE_MAX} required onInput={(e) => setTitle(e.currentTarget.value)} />
        </label>
        <EmojiField value={emoji} onChange={setEmoji} />
        {v2 && (
          <label class="field">
            <span>說明（選填）</span>
            <textarea value={description} rows={3} onInput={(e) => setDescription(e.currentTarget.value)} />
          </label>
        )}
      </form>
      {!v2 && <p class="hint">這台伺服器沒有開放跨來源使用 OCS，所以無法在這裡修改表格說明與欄位順序；可使用 Nextcloud 網頁版修改。</p>}
      <section class="settings-section">
        <h3>欄位</h3>
        {columns.length === 0 ? <p class="hint">還沒有欄位。</p> : (
          <ul class="column-list">
            {columns.map((c, i) => (
              <li key={c.id}>
                {v2 && (
                  <span class="order-btns">
                    <button class="btn icon-only" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`將「${c.title}」上移`} title="上移">↑</button>
                    <button class="btn icon-only" disabled={busy || i === columns.length - 1} onClick={() => move(i, 1)} aria-label={`將「${c.title}」下移`} title="下移">↓</button>
                  </span>
                )}
                <span class="title">{c.title}</span>
                <span class="type">{TYPE_LABEL[kindOf(c)] ?? c.type}</span>
                <button class="btn" onClick={() => onEditColumn(c.id)}>編輯</button>
              </li>
            ))}
          </ul>
        )}
        <button class="btn" onClick={() => onEditColumn('new')}>新增欄位</button>
      </section>
      <section class="settings-section">
        <h3>視圖</h3>
        <p class="hint">視圖顯示表格的部分欄位與符合條件的列，條件由伺服器套用。視圖在本 app 中只能檢視。</p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button class="btn" onClick={() => onNewView(false)}>新增視圖</button>
          <button class="btn" onClick={() => onNewView(true)} disabled={!hasQuery}
            title={hasQuery ? undefined : '目前沒有套用篩選或排序'}>以目前的篩選與排序建立視圖</button>
        </div>
        {hasQuery && <p class="hint">搜尋文字無法存入視圖，只會帶入篩選與排序。</p>}
      </section>
      <section class="settings-section">
        <h3>{node.archived ? '已封存' : '封存'}</h3>
        <p class="hint">
          {node.archived
            ? '這個表格已封存，只在勾選「顯示已封存表格」時出現在清單中。取消封存後會回到清單。'
            : '封存後，表格只在勾選「顯示已封存表格」時出現在清單中。資料不會刪除，可隨時取消封存。封存狀態對所有能看到這個表格的人都生效。'}
        </p>
        {node.archived
          ? <button class="btn" disabled={busy} onClick={() => run({ archived: false }, false)}>取消封存</button>
          : confirmArchive
            ? <>
                <span class="error-text" style={{ marginRight: '8px' }}>確定封存？</span>
                <button class="btn" disabled={busy} onClick={() => run({ archived: true }, false)}>封存</button>
                <button class="btn" onClick={() => setConfirmArchive(false)}>取消</button>
              </>
            : <button class="btn" disabled={busy} onClick={() => setConfirmArchive(true)}>封存表格</button>}
      </section>
      <section class="settings-section">
        <h3>刪除表格</h3>
        {!allowDelete ? <p class="hint">要刪除表格，請先在「設定」中開啟「允許刪除表格與視圖」；也可以改用封存。</p>
          : deleteName === null
            ? <button class="btn danger" disabled={busy} onClick={() => setDeleteName('')}>刪除表格…</button>
            : <div class="notice warn" role="alert">
                <p style={{ margin: '0 0 8px' }}>刪除後，表格「{node.title}」的所有資料、欄位與視圖都會從伺服器上移除，無法復原。若只是暫時不用，請改用封存。</p>
                <label class="field" style={{ marginBottom: '8px' }}>
                  <span>輸入表格名稱以確認</span>
                  <input type="text" value={deleteName} onInput={(e) => setDeleteName(e.currentTarget.value)} autoComplete="off" />
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button class="btn" onClick={() => setDeleteName(null)} disabled={busy}>取消</button>
                  <button class="btn danger-fill" disabled={busy || deleteName.trim() !== node.title.trim()}
                    onClick={async () => {
                      setBusy(true); setError(null)
                      try { await deleteTable(acc, node); openNode(null); onClose() }
                      catch (e) { setError(errorText(e)); setBusy(false) }
                    }}>{busy ? '刪除中…' : '永久刪除'}</button>
                </div>
              </div>}
      </section>
    </Modal>
  )
}
