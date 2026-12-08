// Minimal Nextcloud Tables mock reproducing the CORS/auth behaviour of a stock server:
// - API v1: #[CORS] → Basic auth required, preflight allows Authorization/Content-Type/Accept
// - OCS + OAuth token endpoint: no CORS headers unless `cors` option is set (= reverse proxy)
import http from 'node:http'
import { createState, handle } from './mock-core.mjs'

export { createState }

export function startMockServer({ port = 0, cors = false, state = createState(), redirectUri = '' } = {}) {
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const r = handle(state, { method: req.method, url: req.url, headers: req.headers, body }, { cors, redirectUri })
    res.writeHead(r.status, { 'Content-Type': 'application/json', ...r.headers })
    res.end(r.data === undefined ? '' : JSON.stringify(r.data))
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })))
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const port = Number(process.argv[2] ?? 8081)
  const cors = process.argv.includes('--cors')
  const redirect = process.argv.find((a) => a.startsWith('--redirect='))?.slice(11) ?? ''
  startMockServer({ port, cors, redirectUri: redirect }).then(({ url }) => console.log('mock nextcloud on', url, cors ? '(proxy CORS)' : '(stock CORS)'))
}
