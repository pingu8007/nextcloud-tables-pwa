import { useEffect, useState } from 'preact/hooks'
import { on, type BusEvent } from '../lib/bus'
import { getAccounts, getNodes } from '../lib/db'
import type { Account, NodeMeta } from '../lib/types'

export function useBus(handler: (e: BusEvent) => void, deps: unknown[] = []) {
  useEffect(() => on(handler), deps)
}

export function useAccounts(): Account[] | null {
  const [list, setList] = useState<Account[] | null>(null)
  const load = () => getAccounts().then((a) => setList(a.sort((x, y) => x.createdAt - y.createdAt)))
  useEffect(() => { load() }, [])
  useBus((e) => { if (e.type === 'accounts') load() })
  return list
}

export function useNodes(accounts: Account[] | null): Record<string, NodeMeta[]> {
  const [map, setMap] = useState<Record<string, NodeMeta[]>>({})
  const loadOne = (acc: string) => getNodes(acc).then((n) => setMap((m) => ({ ...m, [acc]: n })))
  useEffect(() => {
    if (!accounts) return
    const ids = new Set(accounts.map((a) => a.id))
    setMap((m) => Object.fromEntries(Object.entries(m).filter(([k]) => ids.has(k))))
    accounts.forEach((a) => loadOne(a.id))
  }, [accounts])
  useBus((e) => { if (e.type === 'nodes') loadOne(e.acc) })
  return map
}

export interface SyncState {
  running: boolean; error?: string; progress?: string; at?: number
  /** The last sync could not reach the server, though the browser may report a connection. */
  unreachable?: boolean
}

export function useSyncState(): Record<string, SyncState> {
  const [s, set] = useState<Record<string, SyncState>>({})
  useBus((e) => {
    if (e.type !== 'sync') return
    set((m) => ({
      ...m,
      [e.acc]: {
        running: e.running, error: e.error, progress: e.progress,
        at: e.running ? m[e.acc]?.at : Date.now(),
        unreachable: e.running ? m[e.acc]?.unreachable : !!e.unreachable,
      },
    }))
  })
  return s
}

export function useOnline(): boolean {
  const [online, set] = useState(navigator.onLine)
  useEffect(() => {
    const up = () => set(true), down = () => set(false)
    addEventListener('online', up)
    addEventListener('offline', down)
    return () => { removeEventListener('online', up); removeEventListener('offline', down) }
  }, [])
  return online
}

/** Open a table or view (null: the start screen). */
export const openNode = (k: string | null) => { location.hash = k ? `#/n/${encodeURIComponent(k)}` : '#/' }

/** Hash route: #/n/<encoded node key> */
export function useRoute(): [string | null, (key: string | null) => void] {
  const parse = () => {
    const m = location.hash.match(/^#\/n\/(.+)$/)
    if (!m) return null
    try { return decodeURIComponent(m[1]) } catch { return null } // malformed link: show the start screen
  }
  const [key, setKey] = useState<string | null>(parse)
  useEffect(() => {
    const h = () => setKey(parse())
    addEventListener('hashchange', h)
    return () => removeEventListener('hashchange', h)
  }, [])
  return [key, openNode]
}
