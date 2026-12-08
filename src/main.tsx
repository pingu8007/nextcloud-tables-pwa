import { render } from 'preact'
import { App } from './ui/app'
import './styles.css'

const start = () => render(<App />, document.getElementById('app')!)
if (import.meta.env.VITE_DEMO) import('./demo').then((d) => d.setupDemo()).finally(start)
else start()

async function registerSW() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || import.meta.env.VITE_DEMO) return
  const hadController = !!navigator.serviceWorker.controller
  const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' })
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
