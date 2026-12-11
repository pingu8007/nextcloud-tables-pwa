// Preferences of this device (not synced to the server).
import { useEffect, useState } from 'preact/hooks'
import { emit } from '../lib/bus'
import { getMeta, setMeta } from '../lib/db'
import { useBus } from './store'

export interface Prefs {
  /** drag the edge of a column header to change the column width (saved on the server) */
  dragResize: boolean
  /** ignore widths saved on the server and always fit columns to their content */
  forceAutoWidth: boolean
}
const DEFAULTS: Prefs = { dragResize: false, forceAutoWidth: false }
const KEY = 'prefs'

export async function loadPrefs(): Promise<Prefs> {
  return { ...DEFAULTS, ...(await getMeta<Partial<Prefs>>(KEY).catch(() => undefined)) }
}

export async function savePrefs(patch: Partial<Prefs>) {
  await setMeta(KEY, { ...(await loadPrefs()), ...patch })
  emit({ type: 'prefs' })
}

export function usePrefs(): Prefs {
  const [p, set] = useState<Prefs>(DEFAULTS)
  useEffect(() => { loadPrefs().then(set) }, [])
  useBus((e) => { if (e.type === 'prefs') loadPrefs().then(set) })
  return p
}
