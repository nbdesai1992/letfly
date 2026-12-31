// Makes a release. Nothing here makes anything public: `upload` adds to a draft, and publishing a draft is done by hand.
//
//   node scripts/release.mjs build            both kinds of Mac, zipped, with a list of checksums, in dist/release
//   node scripts/release.mjs fetch v0.2.0     the same files from a draft that GitHub built
//   node scripts/release.mjs sign             signs the list with the private key, which never leaves this Mac
//   node scripts/release.mjs upload v0.2.0    adds the signature and the install script to the draft
//
// With an Apple Developer membership, set LETFLY_APPLE_IDENTITY to the name of the certificate, and
// APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID to have Apple approve it. Nothing else changes.
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, createSign } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { KEY, readRelease, signed } from '../src/core/update.ts'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'dist/release')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const sh = (cmd, args, more = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...more })
const stop = (why) => {
  console.error(why)
  process.exit(1)
}
const [what, tag] = process.argv.slice(2)
if (tag && tag !== `v${version}`) stop(`package.json says ${version}, not ${tag}.`)

function build() {
  const bin = (n) => join(root, 'node_modules/.bin', n)
  const apple = process.env.LETFLY_APPLE_IDENTITY
  const signing = apple ? [`-c.mac.identity=${apple}`, '-c.mac.hardenedRuntime=true', '-c.mac.entitlements=build-assets/entitlements.plist', '-c.mac.entitlementsInherit=build-assets/entitlements.plist', `-c.mac.notarize=${!!process.env.APPLE_TEAM_ID}`] : []
  rmSync(join(root, 'dist'), { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  sh(bin('electron-vite'), ['build'], { stdio: 'ignore' })
  sh(bin('electron-builder'), ['--mac', 'dir', '--arm64', '--x64', '--publish', 'never', ...signing])
  for (const [arch, dir] of [['arm64', 'mac-arm64'], ['x64', 'mac']]) {
    const app = join(root, 'dist', dir, 'Letfly.app')
    sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    const kind = execFileSync('/usr/bin/lipo', ['-archs', join(app, 'Contents/MacOS/Letfly')], { encoding: 'utf8' }).trim()
    if (kind !== (arch === 'x64' ? 'x86_64' : arch)) stop(`${dir} holds an app for ${kind}`)
    sh('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, join(out, `Letfly-${version}-mac-${arch}.zip`)])
  }
  writeFileSync(join(out, 'SHA256SUMS'), list())
}

const zips = () => readdirSync(out).filter((f) => f.endsWith('.zip')).sort()
const list = () => zips().map((f) => `${createHash('sha256').update(readFileSync(join(out, f))).digest('hex')}  ${f}\n`).join('')

function sign() {
  const text = readFileSync(join(out, 'SHA256SUMS'), 'utf8')
  if (text !== list()) stop('SHA256SUMS does not match the files beside it.')
  const r = readRelease(text)
  if (r?.version !== version || !r.files.arm64 || !r.files.x64) stop(`That is not a whole release of ${version}.`)
  const at = process.env.LETFLY_KEY_FILE ?? join(homedir(), 'Developer/letfly-keys/release.pem')
  if (!existsSync(at)) stop(`There is no key at ${at}.`)
  const key = readFileSync(at, 'utf8')
  if (createPublicKey(key).export({ type: 'spki', format: 'pem' }) !== KEY) stop('That key is not the one the app was built to trust.')
  const sig = createSign('sha256').update(text).sign(key)
  if (!signed(Buffer.from(text), sig)) stop('The signature does not check out.')
  writeFileSync(join(out, 'SHA256SUMS.sig'), sig)
  copyFileSync(join(root, 'install.sh'), join(out, 'install.sh'))
}

if (what === 'build') build()
else if (what === 'sign') sign()
else if (what === 'fetch' && tag) {
  rmSync(out, { recursive: true, force: true })
  sh('gh', ['release', 'download', tag, '--dir', out, '--pattern', '*.zip', '--pattern', 'SHA256SUMS'])
} else if (what === 'upload' && tag) {
  sign()
  sh('gh', ['release', 'upload', tag, ...['SHA256SUMS', 'SHA256SUMS.sig', 'install.sh', ...zips()].map((f) => join(out, f)), '--clobber'])
} else stop('Use build, fetch <tag>, sign or upload <tag>.')
console.log(readdirSync(out).map((f) => `  ${f}`).join('\n'))
