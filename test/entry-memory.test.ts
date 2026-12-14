import { describe, expect, it } from 'vitest'
import { getMeta, purgeAccount } from '../src/lib/db'
import { EMPTY_MEMORY, loadEntryMemory, saveEntryMemory } from '../src/lib/entry-memory'

describe('"再做一筆" memory', () => {
  it('is kept per table or view, and only for checked fields', async () => {
    await saveEntryMemory('a|t|1', { again: true, fields: [1, 3], values: { 1: '甲', 2: 'not checked', 3: ['x'] as never } })
    await saveEntryMemory('a|v|5', { again: true, fields: [2], values: { 2: 7 } })
    expect(await loadEntryMemory('a|t|1')).toEqual({ again: true, fields: [1, 3], values: { 1: '甲', 3: ['x'] } })
    expect(await loadEntryMemory('a|v|5')).toEqual({ again: true, fields: [2], values: { 2: 7 } })
    expect(await loadEntryMemory('a|t|2')).toEqual(EMPTY_MEMORY)
  })

  it('turning it off deletes the memory', async () => {
    await saveEntryMemory('a|t|1', EMPTY_MEMORY)
    expect(await getMeta('entry:a|t|1')).toBeUndefined()
    expect(await loadEntryMemory('a|t|1')).toEqual(EMPTY_MEMORY)
  })

  it('is removed with the account, and only that account', async () => {
    await saveEntryMemory('b|t|1', { again: true, fields: [1], values: { 1: 'b' } })
    await purgeAccount('a')
    expect(await getMeta('entry:a|v|5')).toBeUndefined()
    expect((await loadEntryMemory('b|t|1')).values).toEqual({ 1: 'b' })
  })
})
