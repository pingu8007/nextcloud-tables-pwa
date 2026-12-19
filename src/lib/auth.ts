// Account login (OAuth2 authorization code / app password) and token refresh.
// Usable from window and service worker (no DOM access).
import { addressSpaceInit } from './local-network'
import { HttpError, NetworkError, normalizeServer, ownUserIdFromTables, rawRequest, TablesClient, type ApiTable, type SecretProvider } from './api'
import { getAccount, getMeta, patchAccount, putAccount, setMeta } from './db'
import type { Account } from './types'
import { emit } from './bus'

const accountId = (userId: string, server: string) => `${userId}@${server.replace(/^https?:\/\//, '')}`

// ---------- app password ----------

export async function loginWithAppPassword(serverInput: string, user: string, password: string): Promise<Account> {
  const server = normalizeServer(serverInput)
  const loginName = user.trim()
  // validate: the Tables v1 index is the cheapest authenticated CORS-enabled call
  const tables = await rawRequest(server, loginName, password, '/index.php/apps/tables/api/1/tables', { timeoutMs: 20000 }) as ApiTable[]
  // The login name may differ from the user id (e-mail, LDAP). Without OCS the id can
  // only be learned from an unshared table of the user; refreshNav keeps looking.
  const userId = ownUserIdFromTables(tables) ?? loginName
  const acc: Account = {
    id: accountId(loginName, server),
    server,
    userId,
    loginName,
    displayName: loginName,
    authType: 'apppassword',
    secret: password,
    createdAt: Date.now(),
  }
  const prev = await getAccount(acc.id)
  if (prev) acc.createdAt = prev.createdAt
  await putAccount(acc)
  emit({ type: 'accounts' })
  return acc
}

// ---------- OAuth2 ----------

interface PendingOAuth {
  state: string
  server: string
  clientId: string
  clientSecret: string
  /** login name typed at the Nextcloud login, if it differs from the user id */
  loginName?: string
  createdAt: number
}

const PENDING_KEY = 'oauth-pending'

function randomState(): string {
  const a = new Uint8Array(24)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Returns the authorize URL the window should navigate to. */
export async function beginOAuth(serverInput: string, clientId: string, clientSecret: string, loginName = ''): Promise<string> {
  const server = normalizeServer(serverInput)
  const pending: PendingOAuth = {
    state: randomState(),
    server,
    clientId: clientId.trim(),
    clientSecret: clientSecret.trim(),
    loginName: loginName.trim() || undefined,
    createdAt: Date.now(),
  }
  await setMeta(PENDING_KEY, pending)
  // Nextcloud redirects to the redirect URI registered for the client; redirect_uri is ignored.
  const q = new URLSearchParams({ response_type: 'code', client_id: pending.clientId, state: pending.state })
  return `${server}/index.php/apps/oauth2/authorize?${q}`
}

interface TokenResponse {
  access_token: string
  token_type: string
  expires_in: number
  refresh_token: string
  user_id: string
}

async function tokenRequest(server: string, params: Record<string, string>): Promise<TokenResponse> {
  // form-urlencoded without custom headers = CORS "simple request" (no preflight needed),
  // but the response still needs Access-Control-Allow-Origin from the server/proxy.
  let res: Response
  try {
    res = await fetch(`${server}/index.php/apps/oauth2/api/v1/token`, {
      method: 'POST',
      body: new URLSearchParams(params),
      credentials: 'omit',
      cache: 'no-store',
      ...addressSpaceInit(server),
    } as RequestInit)
  } catch (e) {
    throw new NetworkError(`token endpoint unreachable (${(e as Error).message}); CORS for the OAuth token endpoint is probably not configured`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    throw new HttpError(res.status === 200 ? 400 : res.status, data.error ? `OAuth: ${data.error}` : `OAuth HTTP ${res.status}`, data)
  }
  return data as TokenResponse
}

/** Handle ?code=&state= after the redirect back. Returns the account, or null if not a callback. */
export async function completeOAuth(search: string): Promise<Account | null> {
  const q = new URLSearchParams(search)
  const code = q.get('code')
  const state = q.get('state')
  const err = q.get('error')
  if (!state || (!code && !err)) return null
  const pending = await getMeta<PendingOAuth>(PENDING_KEY)
  await setMeta(PENDING_KEY, null)
  if (!pending || pending.state !== state) throw new Error('OAuth state 不符，請重新登入')
  if (err) throw new Error(`OAuth 授權被拒絕：${err}`)
  if (Date.now() - pending.createdAt > 15 * 60_000) throw new Error('OAuth 流程逾時，請重新登入')

  const t = await tokenRequest(pending.server, {
    grant_type: 'authorization_code',
    code: code!,
    client_id: pending.clientId,
    client_secret: pending.clientSecret,
  })
  const acc: Account = {
    id: accountId(t.user_id, pending.server),
    server: pending.server,
    userId: t.user_id,
    // the token only works for Basic auth with the login name used when authorizing
    loginName: pending.loginName,
    displayName: t.user_id,
    authType: 'oauth',
    secret: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: Date.now() + (t.expires_in - 60) * 1000,
    clientId: pending.clientId,
    clientSecret: pending.clientSecret,
    createdAt: Date.now(),
  }
  const prev = await getAccount(acc.id)
  if (prev) acc.createdAt = prev.createdAt
  await putAccount(acc)
  emit({ type: 'accounts' })
  return acc
}

/**
 * Nextcloud rotates the refresh token on every use and the old one becomes invalid, so
 * refreshes must be serialized across tabs and the service worker (Web Locks API).
 */
async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(name, fn) as Promise<T>
  }
  return fn()
}

async function refresh(accId: string, failedSecret: string | null): Promise<Account> {
  return withLock(`nct-token:${accId}`, async () => {
    // re-read inside the lock: another context may have refreshed already
    const acc = await getAccount(accId)
    if (!acc) throw new Error('account removed')
    // still valid and not the token that was just rejected → someone else refreshed already
    if (acc.expiresAt && acc.expiresAt > Date.now() && acc.secret !== failedSecret) return acc
    if (!acc.refreshToken || !acc.clientId) throw new HttpError(401, 'no refresh token')
    try {
      const t = await tokenRequest(acc.server, {
        grant_type: 'refresh_token',
        refresh_token: acc.refreshToken,
        client_id: acc.clientId,
        client_secret: acc.clientSecret ?? '',
      })
      const updated = await patchAccount(accId, {
        secret: t.access_token,
        refreshToken: t.refresh_token,
        expiresAt: Date.now() + (t.expires_in - 60) * 1000,
      }, ['authError'])
      if (!updated) throw new Error('account removed')
      return updated
    } catch (e) {
      // Only a rejection of the refresh token or client (HTTP 400/401 with an OAuth error,
      // e.g. invalid_grant) means the login is gone. Throttling (429), server errors and
      // network problems are temporary: the refresh token was not used, retry later.
      if (e instanceof HttpError && (e.status === 400 || e.status === 401) &&
        typeof (e.body as { error?: unknown } | undefined)?.error === 'string') {
        await markAuthError(acc, '登入已失效，請重新授權')
      }
      throw e
    }
  })
}

export const secretProvider: SecretProvider = async (acc, forceRefresh = false) => {
  if (acc.authType !== 'oauth') return acc.secret // app password; '' for session
  if (!forceRefresh && acc.expiresAt && acc.expiresAt > Date.now()) return acc.secret
  const fresh = await refresh(acc.id, forceRefresh ? acc.secret : null)
  // keep the caller's object in sync
  Object.assign(acc, fresh)
  return fresh.secret
}

export const clientFor = (acc: Account) => new TablesClient(acc, secretProvider)

export async function markAuthError(acc: Account, message: string) {
  if (await patchAccount(acc.id, { authError: message })) emit({ type: 'accounts' })
}
