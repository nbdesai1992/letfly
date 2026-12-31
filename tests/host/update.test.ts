import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KEY } from '../../src/core/update'
import { swap, Updater } from '../../src/main/update'
import { until } from './kit'

/** Releases served from this Mac, signed with a key made for the test, and broken in every way we could think of. */
const pair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const [mine, other] = [pair(), pair()]
let dir: string
let server: Server
let from: string
const files = new Map<string, Buffer>()
const asked: string[] = []
/** Send only this much of any zip, then hang up. */
let cut = 0

beforeEach(async () => {
  dir = realpathSync(mkdtempSync('/tmp/lu-'))
  mkdirSync(join(dir, 'Applications'))
  mkdirSync(join(dir, 'home/Library/Application Support/Letfly'), { recursive: true })
  files.clear()
  asked.length = 0
  cut = 0
  server = createServer((q, r) => {
    const name = q.url!.slice(1)
    asked.push(name)
    const f = files.get(name)
    if (!f) return void r.writeHead(404).end()
    r.writeHead(200, { 'content-length': f.length })
    if (cut && name.endsWith('.zip')) return void r.write(f.subarray(0, cut), () => setTimeout(() => r.destroy(), 30))
    r.end(f)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  from = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(() => {
  server.closeAllConnections()
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A very small app, whole and signed the way ours is. */
function makeApp(at: string, version: string, id = 'dev.letfly.app'): string {
  mkdirSync(join(at, 'Contents/MacOS'), { recursive: true })
  writeFileSync(join(at, 'Contents/MacOS/Letfly'), `#!/bin/sh\necho ${version}\n`)
  chmodSync(join(at, 'Contents/MacOS/Letfly'), 0o755)
  writeFileSync(join(at, 'Contents/Info.plist'), `<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleExecutable</key><string>Letfly</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`)
  execFileSync('/usr/bin/codesign', ['--force', '-s', '-', at], { stdio: 'ignore' })
  return at
}
/** Something that other programs see as running from this path. */
const pretend = (path: string) => spawn('/bin/bash', ['-c', 'exec -a "$1" sleep 60', 'sh', path], { stdio: 'ignore' })
function publish(version: string, { app = version, id, key = mine.privateKey }: { app?: string; id?: string; key?: string } = {}): void {
  const at = makeApp(join(dir, `made-${version}/Letfly.app`), app, id)
  let list = ''
  for (const arch of ['arm64', 'x64']) {
    const zip = join(dir, 'made.zip')
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', at, zip])
    const bytes = readFileSync(zip)
    files.set(`Letfly-${version}-mac-${arch}.zip`, bytes)
    list += `${createHash('sha256').update(bytes).digest('hex')}  Letfly-${version}-mac-${arch}.zip\n`
  }
  files.set('SHA256SUMS', Buffer.from(list))
  files.set('SHA256SUMS.sig', createSign('sha256').update(list).sign(key))
}
const bend = (name: string): void => {
  const f = Buffer.from(files.get(name)!)
  f[Math.floor(f.length / 2)]! ^= 1
  files.set(name, f)
}
const place = (): string => join(dir, 'Applications/Letfly.app')
const version = (at = place()): string => execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(at, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
const whole = (at = place()): void => void execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', at], { stdio: 'ignore' })
const updater = (more: object = {}): Updater => new Updater({ from, key: mine.publicKey, arch: 'arm64', have: '0.1.0', bundle: place(), dir: join(dir, 'home/updates'), ...more })
const beside = (): string[] => readdirSync(join(dir, 'Applications')).sort()

describe('an update', () => {
  it('is fetched, waits, and takes the old app’s place in one step', async () => {
    makeApp(place(), '0.1.0')
    publish('0.2.0')
    const seen: string[] = []
    const u = new Updater({ from, key: mine.publicKey, arch: 'arm64', have: '0.1.0', bundle: place(), dir: join(dir, 'home/updates') }, (x) => void (seen.at(-1) !== x.at && seen.push(x.at)))
    await Promise.all([u.check(), u.check()])
    expect(seen).toEqual(['looking', 'fetching', 'ready'])
    expect(asked.filter((a) => a.endsWith('.zip'))).toEqual(['Letfly-0.2.0-mac-arm64.zip'])
    // Nothing about the app has changed yet.
    expect(version()).toBe('0.1.0')
    expect(beside()).toEqual(['Letfly.app'])
    // Looking again, now or after opening the app again, does not fetch it twice.
    await u.check()
    await updater().check()
    expect(asked.filter((a) => a.endsWith('.zip'))).toHaveLength(1)
    await u.install()
    expect(version()).toBe('0.2.0')
    whole()
    // The old one is beside it while it still runs, and goes once it does not.
    const left = beside().find((f) => f.startsWith('.'))!
    expect(version(join(dir, 'Applications', left))).toBe('0.1.0')
    execFileSync('/bin/mv', [join(dir, 'Applications', left), join(dir, 'Applications/.Letfly.0.2.0.99999.app')])
    makeApp(join(dir, 'Applications/.Letfly.0.2.0.99998.app'), '1.0.0', 'com.example.other')
    const next = updater({ have: '0.2.0' })
    await next.tidy()
    expect(beside()).toEqual(['.Letfly.0.2.0.99998.app', 'Letfly.app'])
    expect(readdirSync(join(dir, 'home/updates'))).toEqual([])
    await next.check()
    expect(next.state).toEqual({ at: 'none' })
  })
  it('replaces one that was waiting when a still newer one comes out', async () => {
    makeApp(place(), '0.1.0')
    publish('0.2.0')
    const u = updater()
    await u.check()
    publish('0.3.0')
    await u.check()
    expect(u.state).toEqual({ at: 'ready', version: '0.3.0' })
    expect(readdirSync(join(dir, 'home/updates'))).toEqual(['0.3.0'])
    // Offline, what is waiting still waits.
    files.clear()
    await u.check()
    expect(u.state).toEqual({ at: 'ready', version: '0.3.0' })
  })
  it('is never an older version, or the same one', async () => {
    makeApp(place(), '0.1.0')
    for (const v of ['0.1.0', '0.0.9']) {
      publish(v)
      const u = updater()
      await u.check()
      expect(u.state).toEqual({ at: 'none' })
    }
    expect(asked.some((a) => a.endsWith('.zip'))).toBe(false)
  })
  it.each([
    ['a changed download', () => bend('Letfly-0.2.0-mac-arm64.zip'), 'did not match its signature'],
    ['a changed list', () => files.set('SHA256SUMS', Buffer.from(files.get('SHA256SUMS')!.toString().replace(/^./, (c) => (c === 'a' ? 'b' : 'a')))), 'not signed by Letfly'],
    ['a changed signature', () => bend('SHA256SUMS.sig'), 'not signed by Letfly'],
    ['somebody else’s signature', () => publish('0.2.0', { key: other.privateKey }), 'not signed by Letfly'],
    ['no signature', () => files.delete('SHA256SUMS.sig'), 'could not look'],
    ['a list that never ends', () => files.set('SHA256SUMS', Buffer.alloc(200_000, 'a')), 'could not look'],
    ['an older app under a newer name', () => publish('0.2.0', { app: '0.0.1' }), 'was damaged'],
    ['a different app under our name', () => publish('0.2.0', { id: 'com.example.other' }), 'was damaged']
  ])('is refused, and the old app left alone, for %s', async (_what, spoil, says) => {
    makeApp(place(), '0.1.0')
    publish('0.2.0')
    spoil()
    const u = updater()
    await u.check()
    expect(u.state).toMatchObject({ at: 'failed', why: expect.stringContaining(says) })
    await expect(u.install()).rejects.toThrow('no update')
    expect(existsSync(join(dir, 'home/updates')) ? readdirSync(join(dir, 'home/updates')) : []).toEqual([])
    expect(version()).toBe('0.1.0')
    whole()
    expect(beside()).toEqual(['Letfly.app'])
  })
  it('starts over cleanly after being cut off, in the download or in the middle of anything', async () => {
    makeApp(place(), '0.1.0')
    publish('0.2.0')
    cut = 500
    const u = updater()
    await u.check()
    expect(u.state).toMatchObject({ at: 'failed', why: expect.stringContaining('could not look') })
    expect(version()).toBe('0.1.0')
    // The Mac lost power with half of everything on disk.
    for (const f of ['coming.zip', 'coming/Letfly.app/x', '0.2.0/Letfly.app/Contents/x']) {
      mkdirSync(join(dir, 'home/updates', f, '..'), { recursive: true })
      writeFileSync(join(dir, 'home/updates', f), 'half')
    }
    makeApp(join(dir, 'Applications/.Letfly.0.2.0.99999.app'), '0.2.0')
    rmSync(join(dir, 'Applications/.Letfly.0.2.0.99999.app/Contents/MacOS'), { recursive: true })
    cut = 0
    const again = updater()
    await again.tidy()
    await again.check()
    expect(again.state).toEqual({ at: 'ready', version: '0.2.0' })
    expect(beside()).toEqual(['Letfly.app'])
    // Damaged while it waited: the old one is kept.
    appendFileSync(join(dir, 'home/updates/0.2.0/Letfly.app/Contents/MacOS/Letfly'), 'x')
    await expect(again.install()).rejects.toThrow('the old one was kept')
    expect(version()).toBe('0.1.0')
    expect(beside()).toEqual(['Letfly.app'])
    await updater().check()
  })
  it('says what to do when it cannot change the folder it is in', async () => {
    makeApp(place(), '0.1.0')
    expect(await updater().stuck()).toBeNull()
    chmodSync(join(dir, 'Applications'), 0o555)
    expect(await updater().stuck()).toContain('Run the install line again')
    chmodSync(join(dir, 'Applications'), 0o755)
    expect(await updater({ bundle: null }).stuck()).toContain('built from source')
    expect(await updater({ bundle: '/private/var/folders/x/AppTranslocation/1/d/Letfly.app' }).stuck()).toContain('install line')
  })
  it('never leaves a moment without an app', async () => {
    const [a, b] = [makeApp(join(dir, 'Applications/one.app'), '0.1.0'), makeApp(place(), '0.2.0')]
    const watch = spawn('/bin/sh', ['-c', `n=0; while [ -f "$1/Contents/Info.plist" ]; do n=$((n+1)); [ -e "$2" ] && { echo "$n fine"; exit; }; done; echo gone`, 'sh', b, join(dir, 'stop')])
    let said = ''
    watch.stdout.on('data', (d) => (said += d))
    for (let i = 0; i < 20; i++) await swap(a, b)
    writeFileSync(join(dir, 'stop'), '')
    await until('the watcher', () => said)
    expect(said).toMatch(/^\d{3,} fine/)
    await expect(swap(join(dir, 'nothing.app'), b)).rejects.toThrow()
    expect(version()).toBe('0.2.0')
  }, 30_000)
})

describe('the install line', () => {
  const script = readFileSync(resolve('install.sh'), 'utf8')
  /** As people run it: through a pipe, with our test key in place of the real one. */
  const sh = (args: string[] = [], { text = script, env = {} }: { text?: string; env?: Record<string, string> } = {}): Promise<{ code: number; out: string }> =>
    new Promise((ok) => {
      const p = execFile('/bin/sh', args.length ? ['-s', '--', ...args] : [], { env: { HOME: join(dir, 'home'), PATH: '/nowhere', LETFLY_FROM: from, LETFLY_TO: join(dir, 'Applications'), ...env } }, (e, a, b) => ok({ code: e ? Number(e.code ?? 1) : 0, out: a + b }))
      p.stdin!.end(text.replace(KEY.trim(), mine.publicKey.trim()))
    })
  it('installs the version for this Mac, with nothing for macOS to warn about, and nothing else changed', async () => {
    publish('0.2.0')
    const r = await sh()
    expect(r.out).toContain('Letfly 0.2.0 is in')
    expect(r.code).toBe(0)
    whole()
    expect(asked).toContain(`Letfly-0.2.0-mac-${process.arch}.zip`)
    expect(execFileSync('/usr/bin/xattr', ['-r', place()], { encoding: 'utf8' })).not.toContain('quarantine')
    expect(beside()).toEqual(['Letfly.app'])
    expect(readdirSync(join(dir, 'home'))).toEqual(['Library'])
    // Again, over the old one, while that is open.
    const open = pretend(join(place(), 'Contents/MacOS/Letfly'))
    publish('0.3.0')
    expect((await sh()).out).toContain('It is open now')
    open.kill()
    expect(version()).toBe('0.3.0')
    expect(beside()).toEqual(['Letfly.app'])
  })
  it.each([
    ['a changed download', () => bend(`Letfly-0.2.0-mac-${process.arch}.zip`), 'not the file that was signed'],
    ['a changed list', () => bend('SHA256SUMS'), 'signature is not Letfly'],
    ['somebody else’s signature', () => publish('0.2.0', { key: other.privateKey }), 'signature is not Letfly'],
    ['a download that stops', () => void (cut = 500), 'did not finish'],
    ['no release', () => files.clear(), 'did not work'],
    ['a different app under our name', () => publish('0.2.0', { id: 'com.example.other' }), 'is damaged']
  ])('refuses %s, and leaves what was there', async (_what, spoil, says) => {
    makeApp(place(), '0.1.0')
    publish('0.2.0')
    spoil()
    const r = await sh()
    expect(r.out).toContain(says)
    expect(r.code).toBe(1)
    expect(version()).toBe('0.1.0')
    whole()
    expect(beside()).toEqual(['Letfly.app'])
  })
  it('does not go back to an older version by itself', async () => {
    makeApp(place(), '0.10.0')
    publish('0.9.0')
    const r = await sh()
    expect(r.out).toContain('you have 0.10.0, which is newer than 0.9.0')
    expect(r.code).toBe(1)
    expect(version()).toBe('0.10.0')
    // The same one again is a repair.
    publish('0.10.0')
    expect((await sh()).code).toBe(0)
  })
  it('does nothing at all when only part of the script arrives', async () => {
    publish('0.2.0')
    for (const part of [0.3, 0.6, 0.9, 0.995]) {
      await sh([], { text: script.slice(0, Math.floor(script.length * part)) })
      expect(beside()).toEqual([])
    }
    expect(asked).toEqual([])
  })
  it('leaves other apps, and folders it may not change, alone', async () => {
    publish('0.2.0')
    makeApp(place(), '9.0.0', 'com.example.other')
    expect((await sh()).out).toContain('is a different app')
    expect((await sh(['--uninstall'])).out).toContain('is a different app')
    expect(version()).toBe('9.0.0')
    expect((await sh([], { env: { LETFLY_TO: join(dir, 'none') } })).out).toContain('cannot add apps')
    expect((await sh(['--help'])).code).toBe(1)
  })
  it('takes the app away again, and the rest only when asked', async () => {
    publish('0.2.0')
    const data = join(dir, 'home/Library/Application Support/Letfly')
    writeFileSync(join(data, 'state.json'), '{}')
    await sh()
    // Terminals are still running in the background.
    const host = pretend(join(data, 'hosts/x/Letfly.app/Contents/MacOS/Letfly'))
    await new Promise((r) => setTimeout(r, 200))
    expect((await sh(['--uninstall'])).out).toContain('still has terminals running')
    expect(existsSync(place())).toBe(true)
    host.kill()
    await until('it to end', () => host.exitCode !== null || host.signalCode !== null)
    const r = await sh(['--uninstall'])
    expect(r.out).toContain('Letfly is gone')
    expect(r.out).toContain('settings')
    expect(beside()).toEqual([])
    expect(existsSync(join(data, 'state.json'))).toBe(true)
    await sh()
    expect((await sh(['--uninstall', '--everything'])).code).toBe(0)
    expect(existsSync(data)).toBe(false)
  })
})
