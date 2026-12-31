// Makes a release. Nothing here makes anything public: `upload` adds to a draft, and publishing a draft is done by hand.
//
//   node scripts/release.mjs build            both kinds of Mac, zipped, with a list of checksums, in dist/release
//   node scripts/release.mjs sign             signs that list with the private key, which never leaves this Mac
//   node scripts/release.mjs upload v0.2.0    builds and signs the tagged code here, and puts it in the draft
//
// What gets signed is always built on this Mac. The apps that GitHub builds show that the tag builds and passes its
// tests, and are replaced: signing them would hand the key's trust to anyone who can change a draft or the build there.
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
  // No Node options and no inspector from outside. Running as Node has to stay, since the terminal host is started that way.
  const shut = ['-c.electronFuses.runAsNode=true', '-c.electronFuses.enableNodeOptionsEnvironmentVariable=false', '-c.electronFuses.enableNodeCliInspectArguments=false', '-c.electronFuses.resetAdHocDarwinSignature=true']
  const signing = apple ? [`-c.mac.identity=${apple}`, '-c.mac.hardenedRuntime=true', '-c.mac.entitlements=build-assets/entitlements.plist', '-c.mac.entitlementsInherit=build-assets/entitlements.plist', `-c.mac.notarize=${!!process.env.APPLE_TEAM_ID}`] : []
  rmSync(join(root, 'dist'), { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  sh(bin('electron-vite'), ['build'], { stdio: 'ignore', env: { ...process.env, LETFLY_RELEASE: '1' } })
  if (/LETFLY_UPDATES/.test(readFileSync(join(root, 'out/main/index.js'), 'utf8'))) stop('A release must not listen to anyone about which key to trust.')
  sh(bin('electron-builder'), ['--mac', 'dir', '--arm64', '--x64', '--publish', 'never', ...shut, ...signing])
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

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

if (what === 'build') build()
else if (what === 'sign') sign()
else if (what === 'upload' && tag) {
  if (git('status', '--porcelain')) stop('There are changes here that are not in the tag.')
  if (git('rev-parse', 'HEAD') !== git('rev-parse', `${tag}^{commit}`)) stop(`This is not the code tagged ${tag}. Check it out first.`)
  build()
  sign()
  sh('gh', ['release', 'upload', tag, ...['SHA256SUMS', 'SHA256SUMS.sig', 'install.sh', ...zips()].map((f) => join(out, f)), '--clobber'])
} else stop('Use build, sign or upload <tag>.')
console.log(readdirSync(out).map((f) => `  ${f}`).join('\n'))
