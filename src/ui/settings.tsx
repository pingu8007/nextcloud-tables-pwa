import { useEffect, useState } from 'preact/hooks'
import { getNodes, storageEstimate } from '../lib/db'
import { addViewById, describeError, evictNode, removeAccount, syncAll } from '../lib/sync'
import type { Account } from '../lib/types'
import { Modal } from './modal'
import { isNextcloudBuild } from '../nextcloud'
import { accountLabel } from './nav'
import { savePrefs, usePrefs } from './prefs'

const fmtBytes = (n: number) => n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`

export function Settings({ accounts, onClose, onRelogin, updateReady, onUpdate }: {
  accounts: Account[]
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
  const prefs = usePrefs()

  const refreshUsage = () => storageEstimate().then(setUsage)
  useEffect(() => {
    refreshUsage()
    navigator.storage?.persisted?.().then(setPersisted)
  }, [])

  const clearUnpinned = async () => {
    for (const a of accounts) {
      for (const n of await getNodes(a.id)) if (!n.offline) await evictNode(n)
    }
    await refreshUsage()
    setMsg('已清除未設為離線可用的快取資料')
  }

  const bgSupport = [
    'serviceWorker' in navigator ? 'Service Worker ✓' : 'Service Worker ✗',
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
              ? <button class="btn danger" onClick={async () => { await removeAccount(a.id); setConfirmRemove(null); refreshUsage() }}>確認移除</button>
              : <button class="btn danger" onClick={() => setConfirmRemove(a.id)}>移除</button>)}
          </li>
        ))}
        {accounts.length === 0 && <li class="hint">尚無帳號</li>}
      </ul>
      {isNextcloudBuild && (
        <p class="hint">登出 Nextcloud 時，Nextcloud 會清除此瀏覽器的本機快取；下次登入後需重新下載。</p>
      )}
      {confirmRemove && (
        <p class="hint">移除帳號會刪除此裝置上該帳號的快取資料，伺服器上的資料不受影響。OAuth 授權需另到 Nextcloud「安全性」頁撤銷。</p>
      )}

      <div class="section-title">同步</div>
      <p class="hint">編輯會立即送到伺服器，需要連線；離線時只能檢視已下載的資料。</p>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
        <button class="btn" onClick={() => syncAll({ nav: true, pull: 'offline', wait: true }).catch(() => {})} disabled={!navigator.onLine}>立即同步全部</button>
      </div>

      <div class="section-title">欄寬</div>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.dragResize && !prefs.forceAutoWidth} disabled={prefs.forceAutoWidth}
          onChange={(e) => savePrefs({ dragResize: e.currentTarget.checked })} />
        <span>拖拉欄位標題的右緣調整欄寬{prefs.forceAutoWidth && '（一律使用自動欄寬時無法使用）'}</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>需要表格的管理權限與連線。欄寬存在伺服器上，與 Nextcloud 網頁版及其他使用者共用；要還原為自動欄寬，請到「表格設定」中該欄位的設定清空欄寬。</p>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.forceAutoWidth} onChange={(e) => savePrefs({ forceAutoWidth: e.currentTarget.checked })} />
        <span>一律使用自動欄寬</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>忽略伺服器上設定的欄寬，在此裝置上一律依內容調整。只影響此裝置的顯示。</p>

      <div class="section-title">檢視功能</div>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.cardLayout} onChange={(e) => savePrefs({ cardLayout: e.currentTarget.checked })} />
        <span>卡片模式</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>每一列顯示成一張卡片，適合手機。開啟後，寬度 640 px 以下的螢幕預設使用卡片，工具列可切換卡片與表格。</p>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.hideColumns} onChange={(e) => savePrefs({ hideColumns: e.currentTarget.checked })} />
        <span>本機隱藏欄位</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>在工具列「欄位」選擇此裝置要顯示的欄位，不會變更伺服器。關閉後顯示所有欄位，先前的選擇會保留。</p>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.stats} onChange={(e) => savePrefs({ stats: e.currentTarget.checked })} />
        <span>統計</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>在工具列「Σ」查看目前顯示的列的加總、平均、各選項數量等。</p>

      <div class="section-title">刪除</div>
      <label class="checkbox field-check">
        <input type="checkbox" checked={prefs.allowDelete} onChange={(e) => savePrefs({ allowDelete: e.currentTarget.checked })} />
        <span>允許刪除表格與視圖</span>
      </label>
      <p class="hint" style={{ marginTop: '-8px' }}>開啟後，「表格設定」與「視圖設定」中才會出現刪除按鈕（仍需管理權限與連線）。刪除會在伺服器上移除，無法復原；刪除表格會一併刪除其中所有資料與視圖。只影響這台裝置。</p>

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
      <p class="hint">釘選（圖釘）的表格與檢視會在背景更新；其餘僅在開啟時更新。省流量模式下不在背景下載。編輯需要連線。</p>

      <div class="section-title">關於</div>
      <BuildInfo />
    </Modal>
  )
}

/** Version and the commit this build was made from. */
function BuildInfo() {
  const b = __BUILD_INFO__
  const kind = import.meta.env.VITE_DEMO ? '示範版' : isNextcloudBuild ? 'Nextcloud app' : import.meta.env.MODE === 'android' ? 'Android' : 'PWA'
  return (
    <dl class="build-info">
      <dt>版本</dt><dd>{b.version}（{kind}）</dd>
      <dt>來源</dt>
      <dd>
        {b.commit
          ? <a href={`${b.repo}/commit/${b.commit}`} target="_blank" rel="noopener noreferrer"><code>{b.commit.slice(0, 12)}</code></a>
          : '不明（不是從 git 原始碼建置）'}
        {b.date && `，${b.date.slice(0, 10)}`}
      </dd>
      {b.dirty && <><dt /><dd class="warn">這個版本含有未提交的修改，與上述 commit 的內容不完全相同。</dd></>}
    </dl>
  )
}
