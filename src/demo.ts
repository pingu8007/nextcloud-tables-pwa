// Demo build only (VITE_DEMO=1): an in-browser fake Nextcloud so the UI can be tried
// where no real server is reachable (e.g. a sandboxed preview). Never part of the normal build.
// @ts-expect-error plain JS module shared with the Node mock server
import { createState, handle } from '../test/mock-core.mjs'
import { getAccounts } from './lib/db'
import { loginWithAppPassword } from './lib/auth'

export const DEMO_SERVER = 'https://demo.nextcloud.invalid'
const KEY = 'nct-demo-state'

let state: ReturnType<typeof createState>
try { state = JSON.parse(localStorage.getItem(KEY) ?? '') } catch { state = createState() }
if (!state?.rows) state = createState()
let saveTimer: ReturnType<typeof setTimeout> | undefined
const save = () => {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ ...state, log: [] })) } catch { /* quota */ } }, 300)
}

let offline = false
Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !offline })

const realFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.startsWith(DEMO_SERVER)) return realFetch(input, init)
  await new Promise((r) => setTimeout(r, 120 + Math.random() * 180)) // network latency
  if (offline) throw new TypeError('Failed to fetch (demo offline)')
  const headers: Record<string, string> = {}
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v })
  const body = typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : ''
  const r = handle(state, { method: init?.method ?? 'GET', url: url.slice(DEMO_SERVER.length), headers, body })
  if ((init?.method ?? 'GET') !== 'GET') save()
  return new Response(r.data === undefined ? '' : JSON.stringify(r.data), { status: r.status, headers: { 'Content-Type': 'application/json' } })
}

function setOffline(v: boolean) {
  offline = v
  window.dispatchEvent(new Event(v ? 'offline' : 'online'))
  render()
}

function bobEdits() {
  const r = state.rows.find((x: { id: number }) => x.id === 1)
  if (!r) return
  const cell = r.data.find((d: { columnId: number }) => d.columnId === 1)
  cell.value = `Bob 改過的標題 ${new Date().toLocaleTimeString()}`
  r.lastEditBy = 'bob'
  r.lastEditAt = new Date().toISOString().slice(0, 19).replace('T', ' ')
  save()
  toast('伺服器上的第 #1 列已被 Bob 修改。若你離線時也改了 #1 的「任務」，上傳時會出現衝突。')
}

function reset() {
  localStorage.removeItem(KEY)
  indexedDB.deleteDatabase('nc-tables-pwa')
  location.hash = ''
  location.reload()
}

let bar: HTMLDivElement
function toast(msg: string) {
  const t = document.createElement('div')
  t.className = 'toast'
  t.textContent = msg
  document.body.appendChild(t)
  setTimeout(() => t.remove(), 5000)
}
function render() {
  bar.replaceChildren()
  const label = document.createElement('span')
  label.textContent = '示範模式'
  const mk = (text: string, fn: () => void, primary = false) => {
    const b = document.createElement('button')
    b.className = `btn${primary ? ' primary' : ''}`
    b.textContent = text
    b.onclick = fn
    return b
  }
  bar.append(label,
    mk(offline ? '恢復連線' : '模擬離線', () => setOffline(!offline), offline),
    mk('模擬他人修改 #1', bobEdits),
    mk('重設', reset))
}

export async function setupDemo() {
  bar = document.createElement('div')
  bar.className = 'demo-bar'
  document.body.appendChild(bar)
  render()
  if ((await getAccounts()).length === 0) await loginWithAppPassword(DEMO_SERVER, 'alice', 'app-pass-1')
}
