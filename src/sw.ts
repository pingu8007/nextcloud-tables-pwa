/// <reference lib="webworker" />
// Service worker: app-shell precache + periodic background refresh of pinned tables/views.
// Built by the service-worker plugin in vite.config.ts, which injects __PRECACHE__ and __VERSION__.
import { syncAll } from './lib/sync'

declare const self: ServiceWorkerGlobalScope
declare const __PRECACHE__: string[]
declare const __VERSION__: string

const CACHE = `nct-shell-${__VERSION__}`

// Nextcloud app build: the tables_pwa app prepends `self.__NCT = {assetBase, shell}`
// (static files live under the app folder, the page under the app route).
const NC = (self as unknown as { __NCT?: { assetBase: string; shell: string; worker: string } }).__NCT
const assetBase = NC ? new URL(NC.assetBase, self.location.origin).href : self.registration.scope
const assetUrl = (p: string) => new URL(p, assetBase).href
const SHELL = NC ? new URL(NC.shell, self.location.origin).href : assetUrl('index.html')
/** Nextcloud app build: the query worker comes from an app route (see ServiceWorkerController) */
const WORKER = NC ? new URL(NC.worker, self.location.origin).href : null
/** '/index.php/apps/x/' and '/apps/x/' are the same page */
const samePage = (a: URL, b: URL) => a.origin === b.origin &&
  a.pathname.replace(/^(.*?)\/index\.php\//, '$1/') === b.pathname.replace(/^(.*?)\/index\.php\//, '$1/')

/** Cache the Nextcloud page only if it really is the app (not a redirect to the login form). */
async function cacheShell(cache: Cache, res: Response) {
  if (res.ok && !res.redirected && res.type === 'basic') await cache.put(SHELL, res)
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    // cache: 'reload' bypasses the browser's HTTP cache: hosts such as GitHub Pages let it
    // keep index.html for minutes, and an old index.html would point at files the deploy
    // just removed
    const urls = [...__PRECACHE__.map(assetUrl), ...(WORKER ? [WORKER] : [])]
    await cache.addAll(urls.map((u) => new Request(u, { cache: 'reload' })))
    if (NC) {
      try { await cacheShell(cache, await fetch(SHELL, { credentials: 'same-origin', cache: 'no-store' })) } catch { /* offline: cached on next visit */ }
    }
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('nct-shell-') && k !== CACHE) await caches.delete(k)
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    if (NC && !samePage(url, new URL(SHELL))) return
    // app shell, cache first: it is versioned with the SW, so updates arrive through
    // the SW update flow and offline starts are instant
    event.respondWith((async () => {
      const cache = await caches.open(CACHE)
      const hit = await cache.match(SHELL, { ignoreVary: true, ignoreSearch: true })
      if (hit) return hit
      const res = await fetch(req)
      if (NC) await cacheShell(cache, res.clone())
      return res
    })())
    return
  }
  // same-origin API traffic (Nextcloud app build) goes straight to the network
  if (NC && !url.href.startsWith(assetBase) && !(WORKER && samePage(url, new URL(WORKER)))) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    // ignoreVary: hosts may send "Vary: Origin", and module scripts are requested in CORS mode
    const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true })
    return hit ?? fetch(req)
  })())
})

interface SyncEvent extends ExtendableEvent { tag: string }

// Periodic Background Sync (Chromium, installed PWA only; the browser decides the interval).
self.addEventListener('periodicsync', ((event: SyncEvent) => {
  if (event.tag !== 'nct-refresh') return
  event.waitUntil((async () => {
    // respect data saver
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) return
    // rejects when an account failed, so the browser may retry
    return syncAll({ nav: true, pull: 'offline' })
  })())
}) as EventListener)
