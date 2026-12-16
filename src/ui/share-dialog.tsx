// Share settings of a table or view: who it is shared with and what they may do.
// Changes go to the server at once (needs the manage permission and a connection).
import { useEffect, useRef, useState } from 'preact/hooks'
import { NetworkError, type SharePermission } from '../lib/api'
import { addShare, DEFAULT_PERMISSIONS, listShares, removeShare, searchSharees, setSharePermission, type Share } from '../lib/shares'
import { ocsUsable } from '../lib/structure'
import { describeError } from '../lib/sync'
import type { Account, NodeMeta } from '../lib/types'
import { Icon } from './icons'
import { receiverLabel } from './info-dialog'
import { Modal } from './modal'
import { errorText } from './table-dialogs'

const PERMS: [SharePermission, keyof Share, string][] = [
  ['read', 'permissionRead', '檢視'], ['create', 'permissionCreate', '新增'], ['update', 'permissionUpdate', '修改'],
  ['delete', 'permissionDelete', '刪除'], ['manage', 'permissionManage', '管理'],
]

export function ShareDialog({ acc, node, online, onClose }: { acc: Account; node: NodeMeta; online: boolean; onClose: () => void }) {
  const [shares, setShares] = useState<Share[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | 'add' | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null)
  const load = () => listShares(acc, node).then(setShares, (e) => setError(describeError(e)))
  useEffect(() => { load() }, [])

  const toggle = async (s: Share, which: SharePermission, field: keyof Share, on: boolean) => {
    // shown at once; put back if the server refuses
    const set = (v: boolean) => setShares((l) => l!.map((x) => x.id === s.id ? { ...x, [field]: v } : x))
    setBusy(s.id); setError(''); set(on)
    try {
      await setSharePermission(acc, s, which, on)
    } catch (e) { set(!on); setError(errorText(e)) }
    setBusy(null)
  }
  const remove = async (s: Share) => {
    setBusy(s.id); setError('')
    try { await removeShare(acc, s); setConfirmRemove(null); await load() } catch (e) { setError(errorText(e)) }
    setBusy(null)
  }

  return (
    <Modal title={`共用設定：${`${node.emoji ?? ''} ${node.title}`.trim()}`} onClose={onClose}
      footer={<button class="btn primary" onClick={onClose}>完成</button>}>
      {!online && <p class="notice">離線時無法變更共用設定。</p>}
      {error && <p class="notice error">{error}</p>}
      <AddShare acc={acc} disabled={!online || busy !== null}
        onAdd={async (receiver, type) => {
          setBusy('add'); setError('')
          try { await addShare(acc, node, receiver, type, DEFAULT_PERMISSIONS); await load() } catch (e) { setError(errorText(e)) }
          setBusy(null)
        }} />
      <p class="hint">新加入的對象只有檢視權限，可在下方調整。</p>
      {!shares ? <p class="hint">載入中…</p> : shares.length === 0 ? <p>尚未共用給任何人。</p> : (
        <ul class="share-edit">
          {shares.map((s) => (
            <li key={s.id}>
              <div class="share-head">
                <strong>{receiverLabel(s)}</strong>
                {confirmRemove === s.id ? (
                  <span class="confirm">
                    <button class="btn danger" disabled={!online || busy !== null} onClick={() => remove(s)}>確定移除</button>
                    <button class="btn" onClick={() => setConfirmRemove(null)}>取消</button>
                  </span>
                ) : (
                  <button class="btn icon-only" disabled={!online || busy !== null} onClick={() => setConfirmRemove(s.id)}
                    title="移除共用" aria-label={`移除與 ${receiverLabel(s)} 的共用`}><Icon name="delete" size={18} /></button>
                )}
              </div>
              {confirmRemove === s.id && <p class="hint">{receiverLabel(s)} 將無法再看到這個{node.type === 'table' ? '表格' : '視圖'}。</p>}
              <div class="share-perms" role="group" aria-label={`${receiverLabel(s)} 的權限`}>
                {PERMS.map(([which, field, label]) => (
                  <label class="checkbox" key={which}>
                    {/* every share can read; Tables requires it */}
                    <input type="checkbox" checked={!!s[field]} disabled={!online || busy !== null || which === 'read'}
                      onChange={(e) => toggle(s, which, field, e.currentTarget.checked)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              {s.permissionManage && <p class="hint">管理權限包含其他所有權限，並可變更結構與共用。</p>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** Pick a user or group: from the OCS autocomplete where it is reachable, else by typed id. */
function AddShare({ acc, disabled, onAdd }: { acc: Account; disabled: boolean; onAdd: (receiver: string, type: 'user' | 'group') => void }) {
  // the Tables part of OCS can be open cross-origin while the autocomplete (core) is not:
  // if a search cannot get an answer at all, fall back to typing the id
  const [searchBlocked, setSearchBlocked] = useState(false)
  const search = ocsUsable(acc) && !searchBlocked
  const [text, setText] = useState('')
  const [type, setType] = useState<'user' | 'group'>('user')
  const [hits, setHits] = useState<{ id: string; label: string; type: 'user' | 'group' }[]>([])
  const [searchError, setSearchError] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    if (!search || text.trim().length < 1) { setHits([]); return }
    const n = ++seq.current
    const t = setTimeout(() => searchSharees(acc, text.trim()).then(
      (h) => { if (n === seq.current) { setHits(h); setSearchError('') } },
      (e) => {
        if (n !== seq.current) return
        if (e instanceof NetworkError && acc.authType !== 'session') setSearchBlocked(true)
        else setSearchError(describeError(e))
      }), 250)
    return () => clearTimeout(t)
  }, [text])
  const pick = (id: string, t: 'user' | 'group') => { onAdd(id, t); setText(''); setHits([]) }

  return (
    <div class="add-share">
      <label class="field">
        <span>{search ? '共用給（搜尋使用者或群組）' : '共用給（輸入使用者或群組的 ID）'}</span>
        <div class="add-share-row">
          {!search && (
            <select value={type} onChange={(e) => setType(e.currentTarget.value as 'user' | 'group')} disabled={disabled} aria-label="對象類型">
              <option value="user">使用者</option>
              <option value="group">群組</option>
            </select>
          )}
          <input type="text" value={text} disabled={disabled} autocapitalize="off" spellcheck={false}
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !search && text.trim()) pick(text.trim(), type) }} />
          {!search && <button class="btn" disabled={disabled || !text.trim()} onClick={() => pick(text.trim(), type)}>加入</button>}
        </div>
      </label>
      {!search && <p class="hint">這台伺服器沒有開放跨來源搜尋使用者，請輸入確切的 ID。</p>}
      {searchError && <p class="notice error">搜尋失敗：{searchError}</p>}
      {hits.length > 0 && (
        <ul class="sharee-hits" role="listbox">
          {hits.map((h) => (
            <li key={h.type + h.id}>
              <button role="option" disabled={disabled} onClick={() => pick(h.id, h.type)}>
                <span>{h.label}</span><small>{h.type === 'group' ? '群組' : h.id}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
