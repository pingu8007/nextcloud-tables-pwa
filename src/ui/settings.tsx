import { useEffect, useState } from 'preact/hooks'
import { emit } from '../lib/bus'
import { getNodes, purgeAccount, storageEstimate } from '../lib/db'
import { discardOp, retryOp } from '../lib/outbox'
import { addViewById, describeError, evictNode, syncAll } from '../lib/sync'
import type { Account, NodeMeta, Op } from '../lib/types'
import { Modal } from './modal'
import { isNextcloudBuild } from '../nextcloud'
import { accountLabel } from './nav'

const fmtBytes = (n: number) => n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`

const OP_LABEL: Record<string, string> = { create: '新增', update: '修改', delete: '刪除' }
const STATUS_LABEL: Record<string, string> = { pending: '待上傳', inflight: '上傳中', conflict: '衝突', failed: '失敗' }

export function Settings({ accounts, nodes, ops, onClose, onRelogin, updateReady, onUpdate }: {
  accounts: Account[]
  nodes: Record<string, NodeMeta[]>
  ops: Op[]
  onClose: () => void
  onRelogin: (a: Account) => void
  updateReady: boolean
  onUpdate: () => void
}) {
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [viewIdInput, setViewIdInput] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')

  const refreshUsage = () => storageEstimate().then(setUsage)
  useEffect(() => {
    refreshUsage()
    navigator.storage?.persisted?.().then(setPersisted)
  }, [])

  const nodeTitle = (op: Op) => {
    const list = nodes[op.acc] ?? []
    const n = list.find((x) => x.type === (op.viewId ? 'view' : 'table') && x.id === (op.viewId ?? op.tableId))
    return n?.title ?? `#${op.tableId}`
  }

  const clearUnpinned = async () => {
    for (const a of accounts) {
      for (const n of await getNodes(a.id)) if (!n.offline) await evictNode(n)
    }
    await refreshUsage()
    setMsg('已清除未設為離線可用的快取資料')
  }

  const bgSupport = [
    'serviceWorker' in navigator ? 'Service Worker ✓' : 'Service Worker ✗',
    'SyncManager' in self ? 'Background Sync ✓' : 'Background Sync ✗（僅於開啟時同步）',
    'PeriodicSyncManager' in self ? 'Periodic Sync ✓（需安裝為 App）' : 'Periodic Sync ✗',
  ]

  return (
    <Modal title="設定與同步狀態" onClose={onClose}>
      {msg && <div class="notice">{msg}</div>}
      {updateReady && (
        <div class="notice">有新版本可用。<button class="btn" style={{ marginLeft: '8px' }} onClick={onUpdate}>重新載入</button></div>
      )}

      <div class="section-title">帳號</div>
      <ul class="list">
        {accounts.map((a) => (
          <li key={a.id}>
            <div class="grow">
              <div>{accountLabel(a)}</div>
              <div class="sub">
                {a.authType === 'oauth' ? 'OAuth 2.0' : a.authType === 'session' ? '目前登入的 Nextcloud 使用者' : 'App password'}
                {a.authType !== 'session' && (a.ocsAvailable ? '・OCS 可用（含直接共用的檢視）' : '・僅 API v1')}
                {a.authError && <span class="error-text">・{a.authError}</span>}
              </div>
              {!a.ocsAvailable && (
                <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                  <input type="number" placeholder="檢視 ID" style={{ maxWidth: '140px' }} value={viewIdInput[a.id] ?? ''}
                    onInput={(e) => setViewIdInput((m) => ({ ...m, [a.id]: e.currentTarget.value }))} aria-label="檢視 ID" />
                  <button class="btn" onClick={async () => {
                    try {
                      const n = await addViewById(a, Number(viewIdInput[a.id]))
                      setMsg(`已加入檢視「${n.title}」`)
                    } catch (e) { setMsg(`無法加入檢視：${describeError(e)}`) }
                  }}>加入共用檢視</button>
                </div>
              )}
            </div>
            {a.authError && <button class="btn" onClick={() => onRelogin(a)}>重新登入</button>}
            {!isNextcloudBuild && (confirmRemove === a.id
              ? <button class="btn danger" onClick={async () => { await purgeAccount(a.id); emit({ type: 'accounts' }); setConfirmRemove(null); refreshUsage() }}>確認移除</button>
              : <button class="btn danger" onClick={() => setConfirmRemove(a.id)}>移除</button>)}
          </li>
        ))}
        {accounts.length === 0 && <li class="hint">尚無帳號</li>}
      </ul>
      {isNextcloudBuild && (
        <p class="hint">登出 Nextcloud 時，Nextcloud 會清除此瀏覽器的本機資料，包含快取的表格與<strong>尚未上傳的變更</strong>。登出前請確認下方沒有待上傳的變更。</p>
      )}
      {confirmRemove && (
        <p class="hint">移除帳號會刪除此裝置上該帳號的快取資料與<strong>尚未上傳的變更</strong>，伺服器上的資料不受影響。OAuth 授權需另到 Nextcloud「安全性」頁撤銷。</p>
      )}

      <div class="section-title">待上傳的變更（{ops.length}）</div>
      {ops.length === 0 ? <p class="hint">所有變更皆已同步。</p> : (
        <ul class="list">
          {ops.slice().sort((x, y) => x.seq! - y.seq!).map((op) => (
            <li key={op.seq}>
              <div class="grow">
                <div>{OP_LABEL[op.kind]}・{nodeTitle(op)}・{op.rowId > 0 ? `#${op.rowId}` : '新列'}</div>
                <div class="sub">{STATUS_LABEL[op.status]}{op.error ? `：${op.error}` : ''}・{new Date(op.createdAt).toLocaleString()}</div>
              </div>
              {op.status === 'failed' && <button class="btn" onClick={() => retryOp(op)}>重試</button>}
              {op.status !== 'inflight' && <button class="btn danger" onClick={() => discardOp(op.seq!, op.acc, op.tableId)}>捨棄</button>}
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
        <button class="btn" onClick={() => syncAll({ nav: true, pull: 'offline' })} disabled={!navigator.onLine}>立即同步全部</button>
      </div>

      <div class="section-title">儲存空間</div>
      <p class="hint">
        {usage ? `已使用 ${fmtBytes(usage.usage)}／配額 ${fmtBytes(usage.quota)}` : '無法取得用量'}
        {persisted === false && '・瀏覽器可能在空間不足時清除資料'}
        {persisted === true && '・已取得持久儲存'}
      </p>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {persisted === false && navigator.storage?.persist && (
          <button class="btn" onClick={async () => setPersisted(await navigator.storage.persist())}>申請持久儲存</button>
        )}
        <button class="btn" onClick={clearUnpinned}>清除未設離線的快取</button>
      </div>

      <div class="section-title">背景同步支援</div>
      <p class="hint">{bgSupport.join('・')}</p>
      <p class="hint">釘選（圖釘）的表格與檢視會在背景更新；其餘僅在開啟時更新。省流量模式下背景只上傳變更。</p>
    </Modal>
  )
}
