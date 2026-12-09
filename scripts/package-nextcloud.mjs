// Pack nextcloud-app/ (with the built client in static/) as build/tables_pwa-<version>.tar.gz,
// laid out as Nextcloud expects: a top-level folder named after the app id.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'

const info = readFileSync('nextcloud-app/appinfo/info.xml', 'utf8')
const id = info.match(/<id>([^<]+)<\/id>/)[1]
const version = info.match(/<version>([^<]+)<\/version>/)[1]
if (!existsSync('nextcloud-app/static/index.html') || !existsSync('nextcloud-app/static/sw.js')) {
  throw new Error('run `npm run build:nextcloud` first')
}
mkdirSync('build', { recursive: true })
// only one package in build/, so CI never uploads a stale one (e.g. under an old app id)
for (const f of readdirSync('build')) if (f.endsWith('.tar.gz')) rmSync(`build/${f}`)
const out = `build/${id}-${version}.tar.gz`
execFileSync('tar', [
  '--sort=name', '--owner=0', '--group=0', '--numeric-owner', '--mtime=2000-01-01 00:00Z',
  '-czf', out,
  '--exclude=nextcloud-app/static/_headers',
  '--transform', `s,^nextcloud-app,${id},`,
  'nextcloud-app',
], { stdio: 'inherit' })
console.log(out)
