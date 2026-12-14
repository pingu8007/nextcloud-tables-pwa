import { useEffect, useState } from 'preact/hooks'
import { completeOAuth } from '../lib/auth'
import type { Account } from '../lib/types'
import { AccountDialog } from './account-dialog'
import { Icon } from './icons'
import { Markdown } from './markdown'
import { Modal } from './modal'
import { Navigation } from './nav'
import { readOnlyReasons } from './read-only'
import { ocsUsable, setFavorite } from '../lib/structure'
import { errorText, NewTableDialog } from './table-dialogs'
import { fullSync, startScheduler } from './scheduler'
import { Settings } from './settings'
import { useAccounts, useNodes, useOnline, useRoute, useSyncState } from './store'
import { TableScreen } from './table-screen'
import { getSessionState, isNextcloudBuild, loginUrl, ncConfig, onSessionState } from '../nextcloud'

const nc = isNextcloudBuild ? ncConfig() : null

function useSessionState() {
  const [s, set] = useState(getSessionState())
  useEffect(() => onSessionState(set), [])
  return s
}

/** Nextcloud app build: shown until the logged-in user is known. */
function NcWelcome({ state }: { state: ReturnType<typeof getSessionState> }) {
  return (
    <div class="empty">
      <Icon name={state === 'offline' ? 'cloud-off' : 'table'} size={64} />
      {state === 'logged-out' ? (
        <>
          <h2>請先登入 Nextcloud</h2>
          <a class="btn primary" href={nc ? loginUrl(nc) : '#'}>前往登入</a>
        </>
      ) : state === 'offline' ? (
        <>
          <h2>目前離線</h2>
          <p>此裝置還沒有快取資料。連線後開啟一次，之後即可離線檢視。</p>
        </>
      ) : <h2>正在確認 Nextcloud 登入…</h2>}
    </div>
  )
}

export function App() {
  const accounts = useAccounts()
  const nodes = useNodes(accounts)
  const sync = useSyncState()
  const online = useOnline()
  const [route, go] = useRoute()
  const [navOpen, setNavOpen] = useState(false)
  const [addAccount, setAddAccount] = useState<null | { server?: string; user?: string; mode?: 'oauth' | 'token' }>(null)
  const [settings, setSettings] = useState(false)
  const [roInfo, setRoInfo] = useState(false)
  const [descInfo, setDescInfo] = useState(false)
  const [favError, setFavError] = useState<string | null>(null)
  const [newTableFor, setNewTableFor] = useState<Account | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [updateReady, setUpdateReady] = useState(false)

  useEffect(() => {
    // OAuth redirect back: ?code=…&state=…
    if (!isNextcloudBuild && location.search) {
      completeOAuth(location.search)
        .then((acc) => { if (acc) { setToast(`已登入 ${acc.userId}`); fullSync(true) } })
        .catch((e) => setToast((e as Error).message))
        .finally(() => history.replaceState(null, '', location.pathname + location.hash))
    }
    startScheduler()
    window.addEventListener('nct-update-ready', () => setUpdateReady(true))
    if ((window as Window & { __nctUpdateReady?: boolean }).__nctUpdateReady) setUpdateReady(true)
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  const allNodes = Object.values(nodes).flat()
  const node = route ? allNodes.find((n) => n.key === route) : undefined
  const acc = node ? accounts?.find((a) => a.id === node.acc) : undefined
  const anyRunning = Object.values(sync).some((s) => s.running)
  const authProblems = accounts?.filter((a) => a.authError).length ?? 0

  const select = (k: string) => { go(k); setNavOpen(false) }
  // Nextcloud app: once the server confirmed the session is gone (401) or belongs to
  // another user, the cached tables are hidden. Offline this cannot be known: Nextcloud
  // exposes no session expiry ("remember me" renews it), so the cache stays visible.
  const sessionState = useSessionState()
  const ncLocked = isNextcloudBuild && (sessionState === 'logged-out' || !!accounts?.some((a) => a.authError))
  const relogin = (a: Account) => {
    setSettings(false)
    if (nc) { location.assign(loginUrl(nc)); return }
    setAddAccount({ server: a.server, user: a.userId, mode: a.authType === 'oauth' ? 'oauth' : 'token' })
  }

  const roReasons = node && !ncLocked ? readOnlyReasons(node, online, sync[node.acc]?.unreachable) : []

  return (
    <>
      <header id="header">
        <button class="header-btn menu-toggle" onClick={() => setNavOpen((o) => !o)}
          aria-label={authProblems > 0 ? '選單（有帳號需要重新登入）' : '選單'} aria-expanded={navOpen}>
          <Icon name="menu" />
          {authProblems > 0 && <span class="dot" />}
        </button>
        {nc
          ? <a class="brand" href={nc.home} title="回到 Nextcloud"><Icon name="table" size={24} /><span>Tables</span></a>
          : <div class="brand"><Icon name="table" size={24} /><span>Tables</span></div>}
        <div class="title">
          {node && !ncLocked && <span class="title-text">{`${node.emoji ?? ''} ${node.title}`}</span>}
          {node && !ncLocked && (() => {
            // favorites can only be changed through OCS (API v2)
            const acc = accounts?.find((a) => a.id === node.acc)
            const can = !!acc && ocsUsable(acc) && online && !sync[node.acc]?.unreachable
            if (!can && !node.favorite) return null
            const why = !acc || !ocsUsable(acc) ? '這台伺服器沒有開放跨來源使用 OCS，無法在這裡變更我的最愛'
              : !online || sync[node.acc]?.unreachable ? '連線後才能變更我的最愛' : null
            return (
              <button class={`header-btn fav-btn${node.favorite ? ' on' : ''}`} disabled={!can} aria-pressed={node.favorite}
                title={why ?? (node.favorite ? '從我的最愛移除' : '加入我的最愛')} aria-label={node.favorite ? '從我的最愛移除' : '加入我的最愛'}
                onClick={() => setFavorite(acc!, node, !node.favorite).catch((e) => setFavError(errorText(e)))}>
                <Icon name={node.favorite ? 'star' : 'star-outline'} size={20} />
              </button>
            )
          })()}
          {node && !ncLocked && node.description?.trim() && (
            <button class="header-btn info-btn" onClick={() => setDescInfo(true)} aria-haspopup="dialog" title="說明" aria-label="說明">
              <Icon name="info" size={20} />
            </button>
          )}
          {roReasons.length > 0 && (
            <button class="ro-badge" onClick={() => setRoInfo(true)} aria-haspopup="dialog" title="為什麼只能檢視？">
              <Icon name="lock" size={14} />唯讀
            </button>
          )}
        </div>
        {!online && <span class="header-btn" title="離線中" role="img" aria-label="離線中"><Icon name="cloud-off" /></span>}
        <button class={`header-btn${anyRunning ? ' spin' : ''}`} onClick={() => fullSync(true, true)} disabled={!online}
          title="立即同步" aria-label="立即同步">
          <Icon name="refresh" />
        </button>
      </header>
      <div id="body">
        {accounts && !ncLocked && (
          <Navigation accounts={accounts} nodes={nodes} sync={sync} current={route} onSelect={select}
            onAddAccount={() => { setAddAccount({}); setNavOpen(false) }}
            onNewTable={(a) => { setNewTableFor(a); setNavOpen(false) }} online={online} onSettings={() => { setSettings(true); setNavOpen(false) }}
            open={navOpen} onClose={() => setNavOpen(false)} />
        )}
        <main id="app-content">
          {accounts && (ncLocked || (accounts.length === 0 && isNextcloudBuild))
            ? <NcWelcome state={ncLocked ? 'logged-out' : sessionState} /> : accounts && accounts.length === 0 ? (
            <div class="empty">
              <Icon name="table" size={64} />
              <h2>歡迎使用 Tables 用戶端</h2>
              <p>新增一個 Nextcloud 帳號開始使用。可同時登入多個伺服器與帳號，資料會保存在此裝置供離線檢視。</p>
              <button class="btn primary" onClick={() => setAddAccount({})}><Icon name="plus" size={18} />新增帳號</button>
            </div>
          ) : node && acc ? (
            <TableScreen key={node.key} acc={acc} node={node} sync={sync[acc.id]} online={online} />
          ) : (
            <div class="empty">
              <Icon name="table" size={64} />
              <h2>{route ? '找不到此表格或檢視' : '選擇一個表格或檢視'}</h2>
              <p>{route ? '它可能已被刪除或不再與你共用。' : '從左側清單選擇要開啟的項目。'}</p>
              <button class="btn menu-toggle" onClick={() => setNavOpen(true)}>開啟清單</button>
            </div>
          )}
        </main>
      </div>
      {!isNextcloudBuild && addAccount && <AccountDialog initial={addAccount} onClose={() => { setAddAccount(null); fullSync(true) }} />}
      {newTableFor && (
        <NewTableDialog acc={newTableFor} onClose={() => setNewTableFor(null)}
          onCreated={(key) => { setNewTableFor(null); select(key) }} />
      )}
      {favError && (
        <Modal title="無法變更我的最愛" onClose={() => setFavError(null)}
          footer={<button class="btn primary" onClick={() => setFavError(null)}>知道了</button>}>
          <p>{favError}</p>
        </Modal>
      )}
      {descInfo && node?.description?.trim() && (
        <Modal title={`${node.emoji ?? ''} ${node.title}`.trim()} onClose={() => setDescInfo(false)}
          footer={<button class="btn primary" onClick={() => setDescInfo(false)}>關閉</button>}>
          <Markdown source={node.description} />
        </Modal>
      )}
      {roInfo && roReasons.length > 0 && (
        <Modal title="只能檢視" onClose={() => setRoInfo(false)}
          footer={<button class="btn primary" onClick={() => setRoInfo(false)}>知道了</button>}>
          {roReasons.map((r) => <p key={r}>{r}</p>)}
        </Modal>
      )}
      {settings && accounts && (
        <Settings accounts={accounts} onClose={() => setSettings(false)} onRelogin={relogin}
          updateReady={updateReady} onUpdate={() => window.dispatchEvent(new Event('nct-apply-update'))} />
      )}
      {toast && <div class="toast" role="status">{toast}<button onClick={() => setToast(null)}>關閉</button></div>}
      {updateReady && !settings && !toast && (
        <div class="toast" role="status">有新版本可用<button onClick={() => window.dispatchEvent(new Event('nct-apply-update'))}>重新載入</button></div>
      )}
    </>
  )
}
