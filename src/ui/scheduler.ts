// Foreground sync triggers. Background triggers live in the service worker (sw.ts).
import { on } from '../lib/bus'
import { getAccounts, getNodes } from '../lib/db'
import { syncAccount, syncAll } from '../lib/sync'
import { getSessionState, isNextcloudBuild } from '../nextcloud'

const FOREGROUND_INTERVAL = 5 * 60_000
let lastFull = 0
let pushTimer: ReturnType<typeof setTimeout> | null = null
let currentNode: string | null = null

const saveData = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

export function setCurrentNode(key: string | null) { currentNode = key }

async function registerBackgroundSync() {
  const reg = await navigator.serviceWorker?.getRegistration()
  const r = reg as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }
  try { await r?.sync?.register('nct-outbox') } catch { /* unsupported / denied */ }
}

/** Push queued edits soon (debounced), and ask the SW to retry if we go offline/close. */
export function schedulePush(acc: string) {
  registerBackgroundSync()
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    pushTimer = null
    if (navigator.onLine) syncAccount(acc, { pushOnly: true }).catch(() => {})
  }, 1500)
}

/** Full refresh: navigation + pinned nodes + the open node. */
export async function fullSync(force = false) {
  if (!navigator.onLine) return
  // Nextcloud app build: only once the logged-in user has been confirmed
  if (isNextcloudBuild && getSessionState() !== 'ok') return
  if (!force && Date.now() - lastFull < 60_000) return
  lastFull = Date.now()
  const accounts = await getAccounts()
  for (const a of accounts) {
    if (a.authError) continue
    const nodes = await getNodes(a.id)
    const pull = nodes.filter((n) => (n.offline && !saveData()) || n.key === currentNode).map((n) => n.key)
    syncAccount(a.id, { nav: true, pull }).catch(() => {})
  }
}

export function startScheduler() {
  on((e) => {
    if (e.type === 'outbox') {
      // only react to ops created in this context with pending status; cheap check in sync
      schedulePush(e.acc)
    }
  })
  addEventListener('online', () => fullSync(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastFull > FOREGROUND_INTERVAL) fullSync()
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') fullSync()
  }, FOREGROUND_INTERVAL)
  fullSync(true)
  registerPeriodic()
}

async function registerPeriodic() {
  try {
    const reg = await navigator.serviceWorker?.ready
    const p = (reg as ServiceWorkerRegistration & { periodicSync?: { register(tag: string, o: { minInterval: number }): Promise<void> } })?.periodicSync
    if (!p) return
    const status = await navigator.permissions.query({ name: 'periodic-background-sync' as PermissionName })
    if (status.state === 'granted') await p.register('nct-refresh', { minInterval: 6 * 3600_000 })
  } catch { /* unsupported */ }
}

export const pushAllNow = () => syncAll({ pushOnly: true })
