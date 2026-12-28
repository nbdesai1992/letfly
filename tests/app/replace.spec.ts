import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { App, expect, test } from './kit'

const built = process.env.LETFLY_APP

test('ten terminals carry on while the app is replaced by a newer build', async () => {
  test.skip(!built, 'needs the packaged app')
  test.setTimeout(90_000)
  const place = mkdtempSync('/tmp/lf-place-')
  const at = join(place, 'Letfly.app')
  execFileSync('/bin/cp', ['-Rc', built!, at])
  // Its own folder for copies, as on a real Mac.
  const own = { LETFLY_TEST_COPIES: '' }
  const app = new App(undefined, undefined, own, at)
  await app.open()
  const ids: string[] = []
  for (let i = 0; i < 10; i++) ids.push(await app.shell(app.dir('blog'), i < 4 ? 'desk' : 'bg'))
  for (const id of ids) await app.page.evaluate((x) => (window as any).letfly.write(x, 'i=0; while :; do i=$((i+1)); echo n$i; sleep 0.1; done\r'), id)
  await expect.poll(() => app.text(ids[0]!)).toContain('\nn5')
  const pids = await app.state((s) => Object.fromEntries(Object.values(s.terms).map((t) => [t.id, t.pid])))
  const desk = await app.desk()

  // The new build moves into place while the old app is still open.
  const next = join(place, 'next.app')
  execFileSync('/bin/cp', ['-Rc', built!, next])
  appendFileSync(join(next, 'Contents/Resources/app/out/main/host.js'), '\n// a newer build\n')
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '-s', '-', next], { stdio: 'ignore' })
  renameSync(at, join(place, 'old.app'))
  renameSync(next, at)
  rmSync(join(place, 'old.app'), { recursive: true })
  await app.quit()

  const newer = new App(app.home, app.data, own, at)
  await newer.open()
  expect(await newer.desk()).toBe(desk)
  expect(await newer.state((s) => Object.fromEntries(Object.values(s.terms).map((t) => [t.id, t.pid])))).toEqual(pids)
  for (const id of ids) {
    await newer.page.evaluate((x) => (window as any).lf.look(x), id)
    const nums = async () => [...(await newer.text(id)).matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
    await expect.poll(async () => (await nums()).length).toBeGreaterThan(20)
    const n = await nums()
    expect(n).toEqual(n.map((_, i) => i + 1))
  }
  // A new terminal belongs to the new build, beside the old ones.
  await newer.shell(app.home, 'bg')
  expect(newer.hostPids()).toHaveLength(2)
  // When the last old terminal closes, the old copy goes.
  for (const id of ids) await newer.page.evaluate((x) => (window as any).letfly.closeTerm(x), id)
  await expect.poll(() => newer.hostPids().length, { timeout: 15_000 }).toBe(1)
  expect(newer.errors).toEqual([])
  await newer.end()
  rmSync(place, { recursive: true, force: true })
})

test('the helper that starts shells may run, in both kinds of Mac', () => {
  test.skip(!built, 'needs the packaged app')
  for (const arch of ['arm64', 'x64']) {
    const f = join(built!, `Contents/Resources/app/node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`)
    expect(existsSync(f)).toBe(true)
    expect(statSync(f).mode & 0o111).toBe(0o111)
  }
})
