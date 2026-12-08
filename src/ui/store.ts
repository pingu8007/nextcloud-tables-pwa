import { useEffect, useState } from 'preact/hooks'
import { on, type BusEvent } from '../lib/bus'
import { getAccounts, getAll, getNodes } from '../lib/db'
import type { Account, NodeMeta, Op } from '../lib/types'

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

export interface SyncState { running: boolean; error?: string; progress?: string; at?: number }

export function useSyncState(): Record<string, SyncState> {
  const [s, set] = useState<Record<string, SyncState>>({})
  useBus((e) => {
    if (e.type !== 'sync') return
    set((m) => ({ ...m, [e.acc]: { running: e.running, error: e.error, progress: e.progress, at: e.running ? m[e.acc]?.at : Date.now() } }))
  })
  return s
}

export function useOutbox(): Op[] {
  const [ops, setOps] = useState<Op[]>([])
  const load = () => getAll<Op>('outbox').then(setOps)
  useEffect(() => { load() }, [])
  useBus((e) => { if (e.type === 'outbox' || e.type === 'accounts') load() })
  return ops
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

/** Hash route: #/n/<encoded node key> */
export function useRoute(): [string | null, (key: string | null) => void] {
  const parse = () => {
    const m = location.hash.match(/^#\/n\/(.+)$/)
    return m ? decodeURIComponent(m[1]) : null
  }
  const [key, setKey] = useState<string | null>(parse)
  useEffect(() => {
    const h = () => setKey(parse())
    addEventListener('hashchange', h)
    return () => removeEventListener('hashchange', h)
  }, [])
  const go = (k: string | null) => { location.hash = k ? `#/n/${encodeURIComponent(k)}` : '#/' }
  return [key, go]
}
