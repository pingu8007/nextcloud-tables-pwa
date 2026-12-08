/// <reference lib="webworker" />
// Service worker: app-shell precache + background sync of queued edits and pinned nodes.
// Built separately by scripts/build-sw.mjs, which injects __PRECACHE__ and __VERSION__.
import { syncAll } from './lib/sync'

declare const self: ServiceWorkerGlobalScope
declare const __PRECACHE__: string[]
declare const __VERSION__: string

const CACHE = `nct-shell-${__VERSION__}`
const scopeUrl = (p: string) => new URL(p, self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await cache.addAll(__PRECACHE__.map(scopeUrl))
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
  // only our own origin; API traffic to Nextcloud goes straight to the network
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    // app shell, cache first: the shell is versioned with the SW, so updates arrive
    // through the SW update flow and offline starts are instant
    event.respondWith((async () => {
      const cache = await caches.open(CACHE)
      return (await cache.match(scopeUrl('./index.html'), { ignoreVary: true })) ?? fetch(req)
    })())
    return
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    // ignoreVary: hosts may send "Vary: Origin", and module scripts are requested in CORS mode
    const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true })
    return hit ?? fetch(req)
  })())
})

// One-off Background Sync (Chromium): push queued edits when connectivity returns,
// even if the app has been closed.
interface SyncEvent extends ExtendableEvent { tag: string }
self.addEventListener('sync', ((event: SyncEvent) => {
  if (event.tag === 'nct-outbox') event.waitUntil(syncAll({ pushOnly: true }))
}) as EventListener)

// Periodic Background Sync (Chromium, installed PWA only; the browser decides the interval).
self.addEventListener('periodicsync', ((event: SyncEvent) => {
  if (event.tag !== 'nct-refresh') return
  event.waitUntil((async () => {
    // respect data saver
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) return syncAll({ pushOnly: true })
    return syncAll({ nav: true, pull: 'offline' })
  })())
}) as EventListener)
