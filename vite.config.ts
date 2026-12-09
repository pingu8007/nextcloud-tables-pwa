import { defineConfig, type Plugin } from 'vite'
import { build as esbuild } from 'esbuild'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

// Strict CSP for the production build (Vite dev needs inline styles for HMR).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  // any Nextcloud instance the user adds; http only for local testing
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

function csp(demo: boolean): Plugin {
  return {
    name: 'csp',
    apply: 'build',
    transformIndexHtml: (html) => {
      html = html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
      if (demo) {
        html = html.replace('<title>Tables</title>', '<title>Tables for Nextcloud 示範</title>\n    <meta name="claude:search" content="Nextcloud Tables 離線優先 PWA 用戶端的示範版，以瀏覽器內模擬的伺服器運作。可瀏覽表格與檢視、篩選排序，連線時可編輯列，並可模擬離線與他人修改。經典 Nextcloud 藍色頂欄介面，類似試算表或資料庫檢視器。" />')
      }
      return html
    },
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

/** Bundle src/sw.ts after the app build and inject the precache list + version hash. */
function serviceWorker(nextcloud: boolean): Plugin {
  let outDir = 'dist'
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir) },
    async closeBundle() {
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split('\\').join('/'))
        .filter((f) => f !== 'sw.js' && f !== '_headers' && !f.endsWith('.map') && f !== 'icon-512.png' && f !== 'icon-maskable-512.png')
        // Nextcloud app: the page comes from the app route (cached by the SW itself), the manifest from theming
        .filter((f) => !nextcloud || (f !== 'index.html' && f !== 'manifest.webmanifest'))
      const hash = createHash('sha256')
      for (const f of files.sort()) hash.update(f).update(readFileSync(join(outDir, f)))
      const precache = files // relative to the asset base (PWA: the SW scope)
      await esbuild({
        entryPoints: ['src/sw.ts'],
        bundle: true,
        format: 'iife',
        target: 'es2020',
        minify: true,
        outfile: join(outDir, 'sw.js'),
        define: {
          __PRECACHE__: JSON.stringify(precache),
          __VERSION__: JSON.stringify(hash.digest('hex').slice(0, 12)),
        },
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  base: './',
  // mode "nextcloud": client for the tables_pwa Nextcloud app (see nextcloud-app/)
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: {
    target: 'es2020',
    sourcemap: false,
    // Nextcloud adds a nonce to <script> tags only; preload links would need one too
    modulePreload: mode === 'nextcloud' ? false : { polyfill: false },
    ...(mode === 'nextcloud' ? { outDir: 'nextcloud-app/static', emptyOutDir: true } : {}),
    assetsInlineLimit: 0,
  },
  worker: {
    format: 'es',
    // Nextcloud app: a fixed name, served by the worker route; an old hashed file left
    // behind by unpacking a new version over an old one cannot be picked by mistake
    ...(mode === 'nextcloud' ? { rollupOptions: { output: { entryFileNames: 'assets/query.worker.js' } } } : {}),
  },
  plugins: [
    // Nextcloud sends its own CSP header (with nonces); no meta policy there
    ...(mode === 'nextcloud' ? [] : [csp(mode === 'demo')]),
    ...(mode === 'demo' ? [] : [serviceWorker(mode === 'nextcloud')]),
  ],
}))
