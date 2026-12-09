// Nextcloud app build only (VITE_TARGET=nextcloud): the page is served by the
// tables_pwa app on the same origin as Nextcloud. The account is always the
// logged-in user; there is no OAuth, app password or account management.
import { HttpError, NetworkError, rawRequest } from './lib/api'
import { emit } from './lib/bus'
import { getAccounts, patchAccount, putAccount } from './lib/db'
import { removeAccount } from './lib/sync'
import type { Account } from './lib/types'

export interface NcConfig {
  /** Nextcloud webroot ('' or e.g. '/nextcloud') */
  webroot: string
  /** URL of the app page (shell) */
  shell: string
  /** URL of the service worker route */
  sw: string
  /** URL of the query worker route (inside the SW scope, unlike the static folder) */
  worker: string
  login: string
  home: string
  primary: string
}

/** Read the paths the PHP controller put on <html data-…>. */
export function ncConfig(): NcConfig | null {
  const d = document.documentElement.dataset
  if (d.target !== 'nextcloud') return null
  return {
    webroot: d.webroot ?? '',
    shell: d.shell ?? location.pathname,
    sw: d.sw ?? '',
    worker: d.worker ?? '',
    login: d.login ?? '/login',
    home: d.home ?? '/',
    primary: d.primary ?? '',
  }
}

export const isNextcloudBuild = import.meta.env.VITE_TARGET === 'nextcloud'

/** Login page that returns to this app afterwards. */
export function loginUrl(cfg: NcConfig): string {
  return `${cfg.login}?redirect_url=${encodeURIComponent(cfg.shell + location.hash)}`
}

export type SessionState = 'ok' | 'offline' | 'logged-out'

interface OcsUser { ocs: { data: { id: string; displayname?: string; 'display-name'?: string } } }

/**
 * Ask Nextcloud who is logged in and make that the only account. Data of any
 * other user left in this browser (normally Nextcloud wipes it on logout) is
 * deleted. Offline, the last known account is kept.
 */
export async function bootstrapSession(cfg: NcConfig): Promise<SessionState> {
  if (cfg.primary) document.documentElement.style.setProperty('--color-primary', cfg.primary)
  const server = location.origin + cfg.webroot
  const accounts = await getAccounts()
  let user: OcsUser['ocs']['data']
  try {
    const r = await rawRequest(server, '', '', '/ocs/v2.php/cloud/user?format=json', { timeoutMs: 8000 }, {}, true) as OcsUser
    user = r.ocs.data
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      for (const a of accounts) {
        if (!a.authError) await patchAccount(a.id, { authError: 'Nextcloud 登入已失效，請重新登入' })
      }
      emit({ type: 'accounts' })
      return 'logged-out'
    }
    if (e instanceof NetworkError || e instanceof HttpError) return 'offline'
    throw e
  }
  const id = `${user.id}@${server.replace(/^https?:\/\//, '')}`
  for (const a of accounts) if (a.id !== id) await removeAccount(a.id)
  const fields = {
    server,
    userId: user.id,
    displayName: user.displayname || user['display-name'] || user.id,
    authType: 'session' as const,
    secret: '',
    ocsAvailable: true,
  }
  if (!(await patchAccount(id, fields, ['authError']))) {
    await putAccount({ id, createdAt: Date.now(), ...fields } satisfies Account)
  }
  emit({ type: 'accounts' })
  return 'ok'
}

// ---- session state for the UI ----

let state: SessionState | 'checking' = 'checking'
const listeners = new Set<(s: SessionState | 'checking') => void>()
export const getSessionState = () => state
export function setSessionState(s: SessionState) {
  state = s
  listeners.forEach((l) => l(s))
}
export function onSessionState(l: (s: SessionState | 'checking') => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
