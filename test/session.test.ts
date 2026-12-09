import { afterEach, describe, expect, it, vi } from 'vitest'
import { rawRequest } from '../src/lib/api'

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
})
