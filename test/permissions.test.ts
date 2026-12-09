import { describe, expect, it } from 'vitest'
import { effectivePermissions } from '../src/lib/api'

const ro = { read: true, create: false, update: false, delete: false, manage: false }
const acc = 'alice@cloud.example.com'

describe('effectivePermissions', () => {
  it('ignores share permissions on unshared elements (Tables reports read-only for the owner)', () => {
    expect(effectivePermissions(acc, { isShared: false, ownership: 'alice', onSharePermissions: ro })).toBeNull()
  })
  it('gives the owner everything even when shared', () => {
    expect(effectivePermissions(acc, { isShared: true, ownership: 'alice', onSharePermissions: ro })).toBeNull()
  })
  it('applies share permissions to elements shared with the user', () => {
    expect(effectivePermissions(acc, { isShared: true, ownership: 'bob', onSharePermissions: ro })).toEqual(ro)
  })
  it('treats manage as all permissions', () => {
    expect(effectivePermissions(acc, { isShared: true, ownership: 'bob', onSharePermissions: { ...ro, manage: true } }))
      .toEqual({ read: true, create: true, update: true, delete: true, manage: true })
  })
  it('handles user ids that contain @', () => {
    expect(effectivePermissions('a@b.c@cloud.example.com', { isShared: true, ownership: 'a@b.c', onSharePermissions: ro })).toBeNull()
  })
})
