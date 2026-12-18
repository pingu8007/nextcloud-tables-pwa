import { render } from 'preact'
import { App } from './ui/app'
import './styles.css'

import { bootstrapSession, isNextcloudBuild, ncConfig, setSessionState } from './nextcloud'
import { fullSync } from './ui/scheduler'
import { loadPrefs } from './ui/prefs'

const nc = isNextcloudBuild ? ncConfig() : null
/**
 * GitHub Pages cannot send frame-ancestors / X-Frame-Options, so the PWA refuses to run
 * inside another site's frame (clickjacking of edit/delete). The Nextcloud app build gets
 * frame-ancestors from Nextcloud's CSP; the demo has to run in a frame.
 */
function framed(): boolean {
  if (nc || import.meta.env.VITE_DEMO) return false
  try { return window.top !== window.self } catch { return true }
}

const start = () => {
  const root = document.getElementById('app')!
  if (framed()) {
    root.textContent = '基於安全考量，此應用程式不能在其他網頁的框架中開啟。'
    return
  }
  // preferences decide the first layout of a table (cards or grid): read them before rendering
  loadPrefs().catch(() => null).then(() => render(<App />, root))
}
if (import.meta.env.VITE_DEMO) import('./demo').then((d) => d.setupDemo()).finally(start)
else start()

// Nextcloud app build: render cached data at once, confirm the logged-in user in the background
if (nc) {
  const check = () => bootstrapSession(nc)
    .then((s) => { setSessionState(s); if (s === 'ok') fullSync(true) })
    .catch(() => setSessionState('offline'))
  check()
  addEventListener('online', check)
}

async function registerSW() {
  // the Android app ships its assets in the APK: no service worker
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || import.meta.env.VITE_DEMO || import.meta.env.MODE === 'android') return
  const hadController = !!navigator.serviceWorker.controller
  const reg = nc
    ? await navigator.serviceWorker.register(nc.sw, { scope: nc.shell })
    : await navigator.serviceWorker.register('./sw.js', { scope: './' })
  const notify = () => {
    (window as Window & { __nctUpdateReady?: boolean }).__nctUpdateReady = true
    window.dispatchEvent(new Event('nct-update-ready'))
  }
  if (reg.waiting && navigator.serviceWorker.controller) notify()
  reg.addEventListener('updatefound', () => {
    const sw = reg.installing
    sw?.addEventListener('statechange', () => {
      if (sw.state === 'installed' && navigator.serviceWorker.controller) notify()
    })
  })
  window.addEventListener('nct-apply-update', () => reg.waiting?.postMessage('skipWaiting'))
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // first install claims the page: nothing to reload
    if (reloading || !hadController) return
    reloading = true
    location.reload()
  })
  // check for updates when the app comes back to the foreground
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {})
  })
}

registerSW().catch(() => {})
