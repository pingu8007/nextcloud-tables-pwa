import { afterEach, describe, expect, it, vi } from 'vitest'
import { rawRequest, TablesClient } from '../src/lib/api'
import type { Account } from '../src/lib/types'

afterEach(() => vi.unstubAllGlobals())

describe('rawRequest in session mode (Nextcloud app build)', () => {
  it('sends cookies and OCS-APIRequest, and no Authorization or requesttoken', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await rawRequest('https://cloud.example.com', '', '', '/index.php/apps/tables/api/1/tables', {}, {}, true)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    expect(init.credentials).toBe('same-origin')
    expect(headers['OCS-APIRequest']).toBe('true')
    expect(headers.Authorization).toBeUndefined()
    expect(headers.requesttoken).toBeUndefined()
  })
  it('uses Basic auth without cookies otherwise', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await rawRequest('https://cloud.example.com', 'alice', 'secret', '/index.php/apps/tables/api/1/tables')
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.credentials).toBe('omit')
    expect((init.headers as Record<string, string>).Authorization).toBe('Basic ' + btoa('alice:secret'))
  })

  it('uses the login name, not the user id, for Basic auth with an app token', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const acc: Account = {
      id: 'x', server: 'https://cloud.example.com', userId: 'alice', loginName: 'alice@example.com', displayName: 'Alice',
      authType: 'oauth', secret: 'tok', expiresAt: Date.now() + 60_000, createdAt: 0,
    }
    await new TablesClient(acc, async (a) => a.secret).listTables()
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe('Basic ' + btoa('alice@example.com:tok'))
  })
})
