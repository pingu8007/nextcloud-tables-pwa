// Access to servers on the local network.
//
// Browsers (Chrome 142+ and other Chromium browsers): a page served from a public address,
// such as GitHub Pages, needs the "local-network" permission to reach a private address
// (RFC 1918, link-local, ULA, .local) and "loopback-network" to reach the device itself. The
// prompt appears on a request; it should follow a user action, and a service worker cannot
// trigger it (its requests fail unless the permission is already granted). An https page
// reaching an http:// local server must also mark the request with targetAddressSpace. The
// legacy permission name "local-network-access" is never queried: older Chrome crashes the
// renderer on it.
//
// Android app (target SDK 37): the ACCESS_LOCAL_NETWORK runtime permission (Android 17+;
// granted implicitly on older versions), checked and requested by the LocalNetwork plugin in
// android/.
//
// The Nextcloud app build talks to its own origin and needs neither.
import { isNextcloudBuild } from '../nextcloud'

export type AddressSpace = 'local' | 'loopback'
export type LocalNetworkState = 'granted' | 'prompt' | 'denied' | 'unsupported'

const isAndroidApp = import.meta.env.MODE === 'android'

function ipv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const p = m.slice(1).map(Number)
  return p.every((n) => n <= 255) ? p : null
}

/** The address space a host is known to be in from its name alone, or null (public or unknown). */
export function knownAddressSpace(host: string): AddressSpace | null {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return 'loopback'
  const v4 = ipv4(h)
  if (v4) {
    const [a, b] = v4
    if (a === 127) return 'loopback'
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'local'
    return null
  }
  if (h.includes(':')) {
    if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return 'local' // ULA fc00::/7, link-local fe80::/10
    return null
  }
  return h.endsWith('.local') ? 'local' : null
}

/** knownAddressSpace() of a server URL. */
export function serverAddressSpace(server: string): AddressSpace | null {
  try { return knownAddressSpace(new URL(server).hostname) } catch { return null }
}

/** fetch() options for a request to `server` (targetAddressSpace when it is known). */
export function addressSpaceInit(server: string): { targetAddressSpace?: AddressSpace } {
  if (isNextcloudBuild || isAndroidApp) return {}
  const space = serverAddressSpace(server)
  return space ? { targetAddressSpace: space } : {}
}

/**
 * Whether a request from this page to `space` crosses into a more private address space;
 * only then does the browser ask (public -> local -> loopback).
 */
function pageNeedsPermission(space: AddressSpace): boolean {
  if (typeof location === 'undefined') return false
  const page = knownAddressSpace(location.hostname)
  return page === null || (page === 'local' && space === 'loopback')
}

type CapPlugin = { check(): Promise<{ state: string }>; request(): Promise<{ state: string }> }
let plugin: Promise<CapPlugin | null> | null = null
function androidPlugin(): Promise<CapPlugin | null> {
  plugin ??= isAndroidApp
    ? import('@capacitor/core').then(({ registerPlugin }) => registerPlugin<CapPlugin>('LocalNetwork')).catch(() => null)
    : Promise.resolve(null)
  return plugin
}

const asState = (s: string): LocalNetworkState => (s === 'granted' || s === 'denied' || s === 'prompt' ? s : 'unsupported')

/**
 * The permission state for reaching `space` (default: the local network). "unsupported": the
 * platform does not gate it (other browsers, older Android, the Nextcloud app build, or a
 * page served from a private address).
 */
export async function localNetworkState(space: AddressSpace = 'local'): Promise<LocalNetworkState> {
  if (isNextcloudBuild) return 'unsupported'
  if (isAndroidApp) {
    const p = await androidPlugin()
    if (!p) return 'unsupported'
    try { return asState((await p.check()).state) } catch { return 'unsupported' }
  }
  if (!pageNeedsPermission(space)) return 'unsupported'
  try {
    const status = await navigator.permissions.query({ name: space === 'local' ? 'local-network' : 'loopback-network' } as unknown as PermissionDescriptor)
    return asState(status.state)
  } catch {
    return 'unsupported' // the browser does not know the permission
  }
}

/**
 * Ask for the permission. Call it from a click: the browser only shows its prompt for a
 * request, so this sends one to `server` (status.php, no credentials) and reports the state
 * afterwards. On Android it shows the system dialog.
 */
export async function requestLocalNetwork(server: string): Promise<LocalNetworkState> {
  if (isAndroidApp) {
    const p = await androidPlugin()
    if (!p) return 'unsupported'
    try { return asState((await p.request()).state) } catch { return 'unsupported' }
  }
  const space = serverAddressSpace(server) ?? 'local'
  try {
    await fetch(`${server}/status.php`, { credentials: 'omit', cache: 'no-store', ...addressSpaceInit(server) })
  } catch { /* denied, unreachable or no CORS: the state below tells which */ }
  return localNetworkState(space)
}
