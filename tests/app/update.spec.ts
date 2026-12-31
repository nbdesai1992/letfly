import { execFileSync } from 'node:child_process'
import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { App, expect, test } from './kit'

/** The whole way, with the packaged app: found, fetched, checked, swapped, restarted, and ten terminals none the wiser. */
const built = process.env.LETFLY_APP

test('an update installs itself with ten terminals still running, and unsaved words are asked about first', async () => {
  test.skip(!built, 'needs the packaged app')
  test.setTimeout(150_000)
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  const place = realpathSync(mkdtempSync('/tmp/lf-update-'))
  const at = join(place, 'Letfly.app')
  execFileSync('/bin/cp', ['-Rc', built!, at])
  // The next version: the same app, saying so.
  const next = join(place, 'next/Letfly.app')
  execFileSync('/bin/mkdir', [join(place, 'next')])
  execFileSync('/bin/cp', ['-Rc', built!, next])
  const pkg = join(next, 'Contents/Resources/app/package.json')
  writeFileSync(pkg, readFileSync(pkg, 'utf8').replace(/"version": *"[^"]+"/, '"version": "9.9.9"'))
  for (const k of ['CFBundleShortVersionString', 'CFBundleVersion']) execFileSync('/usr/bin/plutil', ['-replace', k, '-string', '9.9.9', join(next, 'Contents/Info.plist')])
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '-s', '-', next], { stdio: 'ignore' })
  const name = `Letfly-9.9.9-mac-${process.arch}.zip`
  const zip = join(place, name)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--zlibCompressionLevel', '1', '--sequesterRsrc', '--keepParent', next, zip])
  rmSync(join(place, 'next'), { recursive: true })
  const list = `${createHash('sha256').update(readFileSync(zip)).digest('hex')}  ${name}\n`
  const small: Record<string, Buffer> = { SHA256SUMS: Buffer.from(list), 'SHA256SUMS.sig': createSign('sha256').update(list).sign(key.privateKey) }
  const server = createServer((q, r) => {
    const f = q.url!.slice(1)
    if (small[f]) return void r.end(small[f])
    if (f !== name) return void r.writeHead(404).end()
    r.writeHead(200, { 'content-length': statSync(zip).size })
    createReadStream(zip).pipe(r)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const env = { LETFLY_TEST_COPIES: '', LETFLY_UPDATES: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, LETFLY_UPDATES_KEY: key.publicKey, LETFLY_TEST_STAY: '1' }

  const app = new App(undefined, undefined, env, at)
  await app.open()
  const ids: string[] = []
  for (let i = 0; i < 10; i++) ids.push(await app.shell(app.dir('blog'), i < 4 ? 'desk' : 'bg'))
  for (const id of ids) await app.page.evaluate((x) => (window as any).letfly.write(x, 'i=0; while :; do i=$((i+1)); echo n$i; sleep 0.1; done\r'), id)
  const pids = await app.state((s) => Object.fromEntries(Object.values(s.terms).map((t) => [t.id, t.pid])))
  const note = app.page.locator('#update')
  await expect(note).toContainText('Letfly 9.9.9 is ready. Your terminals keep running while it restarts.', { timeout: 60_000 })
  // Nothing happens until someone says so, and later is an answer.
  await note.locator('.link').click()
  await expect(note).toHaveCount(0)
  await app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items[0]!.submenu!.items.find((i) => i.label === 'Check for Updates…')!.click())
  await expect(note).toBeVisible()
  expect(JSON.parse(readFileSync(join(at, 'Contents/Resources/app/package.json'), 'utf8')).version).not.toBe('9.9.9')

  // Words that are not saved come first.
  const words = app.dir('blog/Gemfile')
  await app.page.evaluate((p) => (window as any).lf.openFile(p, { edit: true }), words)
  await expect(app.page.locator('.codebox[data-ready=true]')).toBeVisible()
  await app.page.waitForTimeout(200)
  await app.page.keyboard.type('kept ')
  await note.locator('.btn').click()
  await expect(app.page.locator('#sheet h2')).toHaveText('Save your changes before quitting?')
  const closed = app.electron.waitForEvent('close', { timeout: 60_000 })
  await app.page.locator('#sheet .hi').click()
  await closed
  expect(readFileSync(words, 'utf8')).toMatch(/^kept /)
  expect(JSON.parse(readFileSync(join(at, 'Contents/Resources/app/package.json'), 'utf8')).version).toBe('9.9.9')
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', at])

  const newer = new App(app.home, app.data, env, at)
  await newer.open()
  expect(await newer.electron.evaluate(({ app: a }) => a.getVersion())).toBe('9.9.9')
  expect(await newer.state((s) => Object.fromEntries(Object.values(s.terms).map((t) => [t.id, t.pid])))).toEqual(pids)
  for (const id of ids) {
    await newer.page.evaluate((x) => (window as any).lf.look(x), id)
    const nums = async () => [...(await newer.text(id)).matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
    await expect.poll(async () => (await nums()).length).toBeGreaterThan(20)
    const n = await nums()
    expect(n).toEqual(n.map((_, i) => i + 1))
  }
  // The new version clears up after the old one, and has nothing more to offer.
  await expect.poll(() => readdirSync(place).filter((f) => f.startsWith('.Letfly')), { timeout: 20_000 }).toEqual([])
  await expect.poll(() => (existsSync(join(newer.data, 'updates')) ? readdirSync(join(newer.data, 'updates')) : [])).toEqual([])
  await expect(newer.page.locator('#update')).toHaveCount(0)
  await newer.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items[0]!.submenu!.items.find((i) => i.label === 'Check for Updates…')!.click())
  await expect(newer.page.locator('.note')).toContainText('You have the newest version, 9.9.9.')
  expect(newer.errors).toEqual([])
  await newer.end()
  server.closeAllConnections()
  server.close()
  rmSync(place, { recursive: true, force: true })
})

test('the first screen says what this is, and takes you to a terminal in your folder', async () => {
  const app = new App()
  const env = { LETFLY_TEST_PICK: app.dir('blog') }
  const first = new App(app.home, app.data, env)
  await first.open({ width: 1440, height: 900 })
  await expect(first.page.locator('.first h1')).toHaveText('Run many terminals. Read the ones that come back.')
  await first.page.screenshot({ path: 'test-results/looks/first-1440.png' })
  await first.page.locator('#w-folder').click()
  await expect(first.page.locator('.first h1')).toHaveText('Start in blog')
  await expect(first.page.locator(`[data-dir="${first.dir('blog')}"]`)).toBeVisible()
  await first.page.locator('#w-term').click()
  await expect(first.page.locator('.pane.focus .ph b')).toHaveText('blog')
  await first.end()
})
