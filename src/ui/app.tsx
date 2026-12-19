import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { completeOAuth } from '../lib/auth'
import type { Account, NodeMeta } from '../lib/types'
import { AccountDialog } from './account-dialog'
import { Icon } from './icons'
import { Modal } from './modal'
import { Navigation } from './nav'
import { readOnlyReasons } from './read-only'
import { ocsUsable, setFavorite } from '../lib/structure'
import { errorText, NewTableDialog } from './table-dialogs'
import { fullSync, startScheduler } from './scheduler'
import { Settings } from './settings'
import { useAccounts, useNodes, useOnline, useRoute, useSyncState } from './store'
import { TableScreen } from './table-screen'
import type { HeaderAction, HeaderActions } from './header-actions'
import { InfoDialog } from './info-dialog'
import { LocalNetworkNotice } from './local-network-notice'
import { textScale } from './text-scale'
import { ShareDialog } from './share-dialog'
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
  const [actions, setActions] = useState<HeaderActions | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  // header width, to decide which optional buttons and the app name fit
  const headerRef = useRef<HTMLElement>(null)
  const [headerW, setHeaderW] = useState(0)
  // sizes of header parts as laid out (CSS px, gaps included), for deciding what fits; parts
  // not shown keep their last measured size. Fixed guesses only until something is measured.
  const [hm, setHm] = useState({ pad: 8, btn: 48, menu: 0, fav: 44, pill1: 44, pill2: 66, brand: 116, titleGap: 8, scale: 1 })
  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeaderW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!moreOpen) return
    const close = (e: Event) => { if (!(e.target as Element).closest?.('.header-menu, .more-btn')) setMoreOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false) }
    addEventListener('pointerdown', close); addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', esc) }
  }, [moreOpen])
  const [addAccount, setAddAccount] = useState<null | { server?: string; user?: string; mode?: 'oauth' | 'token' }>(null)
  const [settings, setSettings] = useState(false)
  const [nodeInfo, setNodeInfo] = useState(false)
  const [shareFor, setShareFor] = useState<NodeMeta | null>(null)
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

  const shownActions = node && !ncLocked ? actions : null
  // favorites can only be changed through OCS (API v2)
  const favAction: HeaderAction | null = (() => {
    if (!node || ncLocked) return null
    const a = accounts?.find((x) => x.id === node.acc)
    const why = !a || !ocsUsable(a) ? '這台伺服器沒有開放跨來源使用 OCS，無法在這裡變更我的最愛'
      : !online || sync[node.acc]?.unreachable ? '連線後才能變更我的最愛' : undefined
    return {
      icon: node.favorite ? 'star' : 'star-outline', label: node.favorite ? '從我的最愛移除' : '加入我的最愛',
      pressed: !!node.favorite, disabledReason: why,
      run: () => { setFavorite(a!, node, !node.favorite).catch((e) => setFavError(errorText(e))) },
    }
  })()
  const syncAction: HeaderAction = {
    icon: 'refresh', label: '立即同步', run: () => fullSync(true, true), disabledReason: online ? undefined : '離線中',
  }
  // the info dialog always has the owner and edit times
  const hasInfo = !!(node && !ncLocked)

  // What fits. Things give way in this order until the title keeps TITLE_MIN:
  // the app name, the optional actions from the last, the second icon of the info capsule,
  // then sync, and then favorite and add together, go to the "more" menu.
  const layout = (() => {
    const { btn: BTN, fav: FAV, pill1: PILL1, pill2: PILL2, brand: BRAND } = hm
    // room for about 6 characters of the title, more when text is enlarged
    const TITLE_MIN = 120 * hm.scale + hm.titleGap
    const n = shownActions?.optional.length ?? 0
    const st = { brand: true, fit: n, pillBoth: roReasons.length > 0, sync: true, fav: !!favAction, add: !!shownActions }
    const width = () => hm.pad + hm.menu + (st.brand ? BRAND : 0) + TITLE_MIN
      + (st.fav ? FAV : 0) + (hasInfo ? (st.pillBoth ? PILL2 : PILL1) : 0)
      + (st.add ? BTN : 0) + (st.sync ? BTN : 0) + st.fit * BTN
      + (st.fit < n || !st.sync || (favAction && !st.fav) || (shownActions && !st.add) ? BTN : 0)
    const steps: (() => boolean)[] = [
      () => st.brand && !(st.brand = false),
      ...Array.from({ length: n }, () => () => st.fit > 0 && !!st.fit--),
      () => st.pillBoth && !(st.pillBoth = false),
      () => st.sync && !(st.sync = false),
      // favorite and add go together, so the row does not look lopsided
      () => (st.fav || st.add) && !(st.fav = st.add = false),
    ]
    // 1 px slack: rounded sizes must not push the last part out
    if (headerW > 0) for (const step of steps) { if (width() <= headerW - 1) break; step() }
    else st.brand = false
    return st
  })()
  // measure what is shown; re-render only when a size really changed
  useLayoutEffect(() => {
    const h = headerRef.current
    if (!h) return
    const cs = getComputedStyle(h)
    const gap = parseFloat(cs.columnGap) || 0
    const w = (sel: string) => {
      const e = h.querySelector<HTMLElement>(sel)
      if (!e || e.offsetParent === null) return null
      const st = getComputedStyle(e)
      return e.getBoundingClientRect().width + (parseFloat(st.marginLeft) || 0) + (parseFloat(st.marginRight) || 0)
    }
    const title = h.querySelector<HTMLElement>('.title')
    const titleGap = title ? parseFloat(getComputedStyle(title).columnGap) || 0 : hm.titleGap
    const next = { ...hm, pad: (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0), scale: textScale(), titleGap }
    const menu = w('.menu-toggle')
    next.menu = menu === null ? 0 : menu + gap
    const btn = w(':scope > .header-btn:not(.menu-toggle)')
    if (btn !== null) next.btn = btn + gap
    const fav = w('.fav-btn')
    if (fav !== null) next.fav = fav + titleGap
    const pill = h.querySelector('.info-pill')
    const pw = w('.info-pill')
    if (pill && pw !== null) next[pill.querySelectorAll('svg').length > 1 ? 'pill2' : 'pill1'] = pw + titleGap
    const brand = w('.brand')
    if (brand !== null) next.brand = brand + gap
    if (Object.keys(next).some((k) => Math.abs(next[k as keyof typeof next] - hm[k as keyof typeof hm]) > 0.5)) setHm(next)
  })

  const menuItems: HeaderAction[] = [
    ...(favAction && !layout.fav ? [favAction] : []),
    ...(shownActions && !layout.add ? [shownActions.add] : []),
    ...(!layout.sync ? [syncAction] : []),
    ...(shownActions?.optional.slice(layout.fit) ?? []),
  ]

  return (
    <>
      <header id="header" ref={headerRef}>
        <button class="header-btn menu-toggle" onClick={() => setNavOpen((o) => !o)}
          aria-label={authProblems > 0 ? '選單（有帳號需要重新登入）' : '選單'} aria-expanded={navOpen}>
          <Icon name="menu" />
          {authProblems > 0 && <span class="dot" />}
        </button>
        {layout.brand && (nc
          ? <a class="brand" href={nc.home} title="回到 Nextcloud"><Icon name="table" size={24} /><span>Tables</span></a>
          : <div class="brand"><Icon name="table" size={24} /><span>Tables</span></div>)}
        <div class="title">
          {favAction && layout.fav && (
            <button class={`header-btn small fav-btn${favAction.pressed ? ' on' : ''}`} disabled={!!favAction.disabledReason}
              aria-pressed={favAction.pressed} title={favAction.disabledReason ?? favAction.label} aria-label={favAction.label}
              onClick={favAction.run}>
              <Icon name={favAction.icon} size={20} />
            </button>
          )}
          {node && !ncLocked && <span class="title-text">{`${node.emoji ?? ''} ${node.title}`}</span>}
          {hasInfo && (
            <button class="info-pill" onClick={() => setNodeInfo(true)} aria-haspopup="dialog"
              title={roReasons.length ? '資訊（唯讀，點擊查看原因）' : '資訊'} aria-label={roReasons.length ? '資訊，唯讀' : '資訊'}>
              {(layout.pillBoth || !roReasons.length) && <Icon name="info" size={18} />}
              {roReasons.length > 0 && <Icon name="lock" size={18} />}
            </button>
          )}
        </div>
        {shownActions && layout.add && <ActionButton a={shownActions.add} />}
        {layout.sync && (
          <button class={`header-btn${anyRunning ? ' spin' : ''}`} onClick={syncAction.run} disabled={!online}
            title={online ? '立即同步' : '立即同步：離線中'} aria-label="立即同步">
            <Icon name="refresh" />
          </button>
        )}
        {shownActions?.optional.slice(0, layout.fit).map((a) => <ActionButton key={a.label} a={a} />)}
        {menuItems.length > 0 && (
          <button class="header-btn more-btn" onClick={() => setMoreOpen((o) => !o)} aria-haspopup="menu" aria-expanded={moreOpen} title="更多功能" aria-label="更多功能">
            <Icon name="dots" />
          </button>
        )}
        {moreOpen && menuItems.length > 0 && (
          <div class="header-menu" role="menu">
            {menuItems.map((a) => (
              <button key={a.label} role="menuitem" class={a.pressed ? 'on' : ''} disabled={!!a.disabledReason}
                onClick={() => { setMoreOpen(false); a.run() }}>
                <Icon name={a.icon} size={20} />
                <span>{a.label}{a.disabledReason && <small>{a.disabledReason}</small>}</span>
              </button>
            ))}
          </div>
        )}
      </header>
      <div id="body">
        {accounts && !ncLocked && (
          <Navigation accounts={accounts} nodes={nodes} sync={sync} current={route} onSelect={select}
            onAddAccount={() => { setAddAccount({}); setNavOpen(false) }}
            onNewTable={(a) => { setNewTableFor(a); setNavOpen(false) }} online={online} onSettings={() => { setSettings(true); setNavOpen(false) }}
            open={navOpen} onClose={() => setNavOpen(false)} />
        )}
        <main id="app-content">
          {accounts && <LocalNetworkNotice accounts={accounts} sync={sync} />}
          {accounts && (ncLocked || (accounts.length === 0 && isNextcloudBuild))
            ? <NcWelcome state={ncLocked ? 'logged-out' : sessionState} /> : accounts && accounts.length === 0 ? (
            <div class="empty">
              <Icon name="table" size={64} />
              <h2>歡迎使用 Tables 用戶端</h2>
              <p>新增一個 Nextcloud 帳號開始使用。可同時登入多個伺服器與帳號，資料會保存在此裝置供離線檢視。</p>
              <button class="btn primary" onClick={() => setAddAccount({})}><Icon name="plus" size={18} />新增帳號</button>
            </div>
          ) : node && acc ? (
            <TableScreen key={node.key} acc={acc} node={node} sync={sync[acc.id]} online={online} onActions={setActions} />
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
      {nodeInfo && node && !ncLocked && (
        <InfoDialog acc={accounts?.find((a) => a.id === node.acc)} node={node} roReasons={roReasons} dataEdit={actions?.dataEdit}
          online={online && !sync[node.acc]?.unreachable} onClose={() => setNodeInfo(false)}
          onShareSettings={() => { setNodeInfo(false); setShareFor(node) }} />
      )}
      {shareFor && accounts?.find((a) => a.id === shareFor.acc) && (
        <ShareDialog acc={accounts.find((a) => a.id === shareFor.acc)!} node={shareFor}
          online={online && !sync[shareFor.acc]?.unreachable} onClose={() => setShareFor(null)} />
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

function ActionButton({ a }: { a: HeaderAction }) {
  return (
    <button class={`header-btn${a.pressed ? ' pressed' : ''}`} onClick={a.run} disabled={!!a.disabledReason}
      title={a.disabledReason ? `${a.label}：${a.disabledReason}` : a.label} aria-label={a.label} aria-pressed={a.pressed}>
      <Icon name={a.icon} />
    </button>
  )
}
