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
  /** show "delete" for tables and views (manage permission needed as well) */
  allowDelete: boolean
  /** card layout (narrow screens open in it; the toolbar switches) */
  cardLayout: boolean
  /** hide columns on this device (toolbar 欄位) */
  hideColumns: boolean
  /** statistics of the shown rows (toolbar Σ) */
  stats: boolean
}
const DEFAULTS: Prefs = { dragResize: false, forceAutoWidth: false, allowDelete: false, cardLayout: false, hideColumns: false, stats: false }
const KEY = 'prefs'

// last loaded value, so screens opened later start with it instead of the defaults (no flicker)
let cached: Prefs | null = null

export async function loadPrefs(): Promise<Prefs> {
  cached = { ...DEFAULTS, ...(await getMeta<Partial<Prefs>>(KEY).catch(() => undefined)) }
  return cached
}

export async function savePrefs(patch: Partial<Prefs>) {
  await setMeta(KEY, { ...(await loadPrefs()), ...patch })
  emit({ type: 'prefs' })
}

export function usePrefs(): Prefs {
  const [p, set] = useState<Prefs>(() => cached ?? DEFAULTS)
  useEffect(() => { loadPrefs().then(set) }, [])
  useBus((e) => { if (e.type === 'prefs') loadPrefs().then(set) })
  return p
}
