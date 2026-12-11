// Cross-context change notifications (tabs, workers, service worker).
export type BusEvent =
  | { type: 'accounts' }
  | { type: 'nodes'; acc: string }
  | { type: 'rows'; acc: string; tableId: number }
  | { type: 'prefs' }
  // unreachable: the last sync failed without reaching the server (cleared by a successful sync)
  | { type: 'sync'; acc: string; running: boolean; error?: string; progress?: string; unreachable?: boolean }

type Listener = (e: BusEvent) => void

const listeners = new Set<Listener>()
let channel: BroadcastChannel | null = null

function ch(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === 'undefined') return channel
  channel = new BroadcastChannel('nc-tables-pwa')
  ;(channel as BroadcastChannel & { unref?: () => void }).unref?.() // Node (tests): don't hold the event loop
  channel.onmessage = (m) => listeners.forEach((l) => l(m.data as BusEvent))
  return channel
}

export function emit(e: BusEvent) {
  listeners.forEach((l) => l(e))
  ch()?.postMessage(e)
}

export function on(l: Listener): () => void {
  ch()
  listeners.add(l)
  return () => listeners.delete(l)
}
