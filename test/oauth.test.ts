import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS test helper
import { createState, startMockServer } from './mock-server.mjs'
import { beginOAuth, completeOAuth } from '../src/lib/auth'
import { get, getAccounts, putAccount } from '../src/lib/db'
import { syncAccount } from '../src/lib/sync'
import type { Account } from '../src/lib/types'

let srv: { server: import('node:http').Server; state: ReturnType<typeof createState>; url: string }
beforeAll(async () => { srv = await startMockServer({ state: createState(), cors: true, redirectUri: 'https://app.example/' }) })
afterAll(() => srv.server.close())

describe('oauth', () => {
  it('authorization code flow, then rotating refresh', async () => {
    const url = await beginOAuth(srv.url, 'cid', 'secret')
    expect(url).toContain('/index.php/apps/oauth2/authorize?response_type=code&client_id=cid&state=')
    const res = await fetch(url, { redirect: 'manual' })
    const loc = new URL(res.headers.get('location')!)
    const acc = (await completeOAuth(loc.search))!
    expect(acc.userId).toBe('alice')
    expect(acc.authType).toBe('oauth')

    // a replayed callback must fail (state consumed)
    await expect(completeOAuth(loc.search)).rejects.toThrow()

    // expire the token: the next sync refreshes it once and uses Basic user:access_token
    const a = (await get<Account>('accounts', acc.id))!
    const oldRefresh = a.refreshToken
    a.expiresAt = Date.now() - 1000
    await putAccount(a)
    await syncAccount(acc.id, { nav: true })
    const b = (await get<Account>('accounts', acc.id))!
    expect(b.refreshToken).not.toBe(oldRefresh)
    expect(b.expiresAt! > Date.now()).toBe(true)
    expect(b.ocsAvailable).toBe(true) // proxy CORS → OCS init works
    expect(srv.state.log.filter((l: string) => l.endsWith('/oauth2/api/v1/token'))).toHaveLength(2)
  })

  it('keeps the login on temporary token endpoint errors, drops it on invalid_grant', async () => {
    const [acc] = await getAccounts()
    const expire = async () => {
      const a = (await get<Account>('accounts', acc.id))!
      a.expiresAt = Date.now() - 1000
      await putAccount(a)
    }
    const realFetch = globalThis.fetch
    const tokenAnswer = (status: number, body: unknown) => vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) =>
      String(args[0]).includes('/oauth2/api/v1/token')
        ? new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
        : realFetch(...args))
    try {
      for (const [status, body] of [[503, {}], [429, {}], [500, { error: 'server' }]] as const) {
        await expire()
        tokenAnswer(status, body)
        await expect(syncAccount(acc.id, { nav: true })).rejects.toBeTruthy()
        expect((await get<Account>('accounts', acc.id))!.authError).toBeUndefined()
      }
      await expire()
      tokenAnswer(400, { error: 'invalid_grant' })
      await expect(syncAccount(acc.id, { nav: true })).rejects.toBeTruthy()
      expect((await get<Account>('accounts', acc.id))!.authError).toBeTruthy()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
