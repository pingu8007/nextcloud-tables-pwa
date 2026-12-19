import { useState } from 'preact/hooks'
import { HttpError, NetworkError, normalizeServer } from '../lib/api'
import { beginOAuth, loginWithAppPassword } from '../lib/auth'
import { localNetworkHint } from './local-network-notice'
import { Modal } from './modal'

export const redirectUri = () => location.origin + location.pathname

function explain(e: unknown): string {
  if (e instanceof NetworkError) {
    return '無法連線。請確認網址正確、伺服器可連線，且憑證有效；若網路正常，多半是伺服器拒絕跨來源請求（CORS），請參考說明文件設定反向代理。'
  }
  if (e instanceof HttpError) {
    if (e.status === 401) return '帳號或 app password 錯誤（401）。'
    if (e.status === 404) return '找不到 Tables API（404）。請確認伺服器已安裝並啟用 Tables app。'
    return `伺服器回應錯誤：${e.status} ${e.message}`
  }
  return (e as Error).message
}

export function AccountDialog({ onClose, initial }: {
  onClose: () => void
  initial?: { server?: string; user?: string; mode?: 'oauth' | 'token' }
}) {
  const [mode, setMode] = useState<'oauth' | 'token'>(initial?.mode ?? 'token')
  const [server, setServer] = useState(initial?.server ?? '')
  const [user, setUser] = useState(initial?.user ?? '')
  const [secret, setSecret] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [oauthLogin, setOauthLogin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: Event) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'token') {
        await loginWithAppPassword(server, user, secret)
        onClose()
      } else {
        location.assign(await beginOAuth(server, clientId, clientSecret, oauthLogin))
      }
    } catch (err) {
      const hint = err instanceof NetworkError ? await localNetworkHint(normalizeServer(server)).catch(() => '') : ''
      setError(hint ? `無法連線。${hint}` : explain(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="新增帳號" onClose={onClose} footer={
      <>
        <button class="btn" type="button" onClick={onClose}>取消</button>
        <button class="btn primary" type="submit" form="account-form" disabled={busy}>
          {busy ? '連線中…' : mode === 'token' ? '登入' : '前往授權'}
        </button>
      </>
    }>
      <div class="tabs" role="tablist">
        <button role="tab" type="button" class={mode === 'token' ? 'active' : ''} onClick={() => setMode('token')}>App password</button>
        <button role="tab" type="button" class={mode === 'oauth' ? 'active' : ''} onClick={() => setMode('oauth')}>OAuth 2.0</button>
      </div>
      {error && <div class="notice error" role="alert">{error}</div>}
      <form id="account-form" onSubmit={submit}>
        <label class="field">
          <span>伺服器網址</span>
          <input type="url" required placeholder="https://cloud.example.com" value={server}
            onInput={(e) => setServer(e.currentTarget.value)} autocomplete="url" inputMode="url" />
        </label>
        {mode === 'token' ? (
          <>
            <label class="field">
              <span>登入名稱</span>
              <input type="text" required value={user} onInput={(e) => setUser(e.currentTarget.value)}
                autocomplete="username" autocapitalize="off" spellcheck={false} />
              <div class="hint">建立 app password 時顯示的登入名稱（可能是 e-mail）。</div>
            </label>
            <label class="field">
              <span>App password</span>
              <input type="password" required value={secret} onInput={(e) => setSecret(e.currentTarget.value)} autocomplete="current-password" />
              <div class="hint">於 Nextcloud「個人設定 → 安全性 → 裝置與工作階段」建立。請勿使用登入密碼。</div>
            </label>
          </>
        ) : (
          <>
            <div class="notice">
              需由管理員在「管理設定 → 安全性 → OAuth 2.0 用戶端」新增用戶端，重新導向 URI 填入：
              <div><code>{redirectUri()}</code></div>
              並且伺服器的 token 端點需允許此網站跨來源存取（見說明文件）。
            </div>
            <label class="field">
              <span>Client ID</span>
              <input type="text" required value={clientId} onInput={(e) => setClientId(e.currentTarget.value)} autocapitalize="off" spellcheck={false} />
            </label>
            <label class="field">
              <span>Client secret</span>
              <input type="password" required value={clientSecret} onInput={(e) => setClientSecret(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>Nextcloud 登入名稱（選填）</span>
              <input type="text" value={oauthLogin} onInput={(e) => setOauthLogin(e.currentTarget.value)} autocapitalize="off" spellcheck={false} />
              <div class="hint">若在 Nextcloud 登入頁輸入的是 e-mail 或 LDAP 帳號（而非使用者名稱），請填入同樣的內容，否則授權後會無法存取。</div>
            </label>
          </>
        )}
      </form>
    </Modal>
  )
}
