// Asks for local network access when a server cannot be reached and the platform gates
// access to the local network (see lib/local-network.ts). The request is sent from the
// button's click, since browsers expect a user action before their prompt.
import { useEffect, useState } from 'preact/hooks'
import { localNetworkState, serverAddressSpace, requestLocalNetwork, type LocalNetworkState } from '../lib/local-network'
import type { Account } from '../lib/types'
import { fullSync } from './scheduler'
import type { SyncState } from './store'

const isAndroidApp = import.meta.env.MODE === 'android'

export const DENIED_HELP = isAndroidApp
  ? '已拒絕「區域網路」權限。請到系統設定 → 應用程式 → 本應用程式 → 權限，允許「附近的裝置」。'
  : '瀏覽器已封鎖這個網站存取區域網路。請在網址列左側的網站資訊 → 網站設定中，將「區域網路存取」改為允許，再重新整理。'

/** A hint to add to a connection error, or '' when local network access is not the issue. */
export async function localNetworkHint(server: string): Promise<string> {
  const state = await localNetworkState(serverAddressSpace(server) ?? 'local')
  if (state === 'denied') return DENIED_HELP
  if (state === 'prompt') return '若伺服器位於區域網路，需要允許「區域網路存取」；請再按一次登入，並在出現的提示中選擇允許。'
  return ''
}

export function LocalNetworkNotice({ accounts, sync }: { accounts: Account[]; sync: Record<string, SyncState | undefined> }) {
  const unreachable = accounts.filter((a) => sync[a.id]?.unreachable)
  const key = unreachable.map((a) => a.id).join(',')
  const [states, setStates] = useState<Record<string, LocalNetworkState>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    Promise.all(unreachable.map(async (a) => [a.id, await localNetworkState(serverAddressSpace(a.server) ?? 'local')] as const)).then((list) => { if (alive) setStates(Object.fromEntries(list)) })
    return () => { alive = false }
  }, [key])

  const asking = unreachable.filter((a) => states[a.id] === 'prompt')
  const denied = unreachable.filter((a) => states[a.id] === 'denied')
  if (!asking.length && !denied.length) return null
  const hosts = (l: Account[]) => l.map((a) => a.server.replace(/^https?:\/\//, '')).join('、')

  const allow = async () => {
    setBusy(true)
    const next: Record<string, LocalNetworkState> = { ...states }
    // one request per server; on Android the system dialog shows once
    for (const a of asking) next[a.id] = await requestLocalNetwork(a.server)
    setStates(next)
    setBusy(false)
    if (asking.some((a) => next[a.id] === 'granted')) fullSync(true, true)
  }

  return (
    <div class={`notice ${denied.length ? 'error' : 'warn'} lna-notice`} role="status">
      {asking.length > 0 && (
        <p>
          無法連線到 {hosts(asking)}。若伺服器位於區域網路，{isAndroidApp ? '本應用程式' : '瀏覽器'}需要你允許「區域網路存取」。
          <button class="btn primary" disabled={busy} onClick={allow}>{busy ? '等待回應…' : '允許存取'}</button>
        </p>
      )}
      {denied.length > 0 && <p>無法連線到 {hosts(denied)}。{DENIED_HELP}</p>}
    </div>
  )
}
