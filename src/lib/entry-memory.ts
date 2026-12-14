// "再做一筆" (add another) for the new-row dialog: whether it is on, which fields keep their
// last value, and those values. Kept per table or view on this device, in the meta store
// under `entry:<node key>`; removed with the account. Turning the option off deletes it.
import { getMeta, setMeta, tx } from './db'
import type { CellValue } from './types'

export interface EntryMemory {
  /** keep the dialog open after saving, for the next row */
  again: boolean
  /** columns whose last value is filled into the next new row */
  fields: number[]
  /** last saved value of each of `fields` (missing until a row is saved) */
  values: Record<number, CellValue>
}

export const EMPTY_MEMORY: EntryMemory = { again: false, fields: [], values: {} }
const key = (nodeKey: string) => `entry:${nodeKey}`

export async function loadEntryMemory(nodeKey: string): Promise<EntryMemory> {
  const m = await getMeta<EntryMemory>(key(nodeKey)).catch(() => undefined)
  return m?.again ? { ...EMPTY_MEMORY, ...m } : EMPTY_MEMORY
}

export async function saveEntryMemory(nodeKey: string, m: EntryMemory): Promise<void> {
  if (!m.again) {
    await tx('meta', 'readwrite', (t) => { t.objectStore('meta').delete(key(nodeKey)) })
    return
  }
  // keep values only for remembered fields
  const values = Object.fromEntries(Object.entries(m.values).filter(([id]) => m.fields.includes(Number(id))))
  await setMeta(key(nodeKey), { again: true, fields: m.fields, values })
}

