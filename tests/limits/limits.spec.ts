import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { App, expect, test } from '../app/kit'

/** The numbers in the brief. Each result is kept, so `npm run verify` can print it. */
const out = 'test-results/numbers'
function keep(name: string, limit: string, value: string, ok: boolean): void {
  mkdirSync(out, { recursive: true })
  writeFileSync(`${out}/${name}.json`, JSON.stringify({ name, limit, value, ok, at: new Date().toISOString() }))
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const ps = () => execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss=,time='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/))
const secs = (t: string) => t.split(':').reduce((s, x) => s * 60 + Number(x), 0)

/** Everything the app is made of: itself, its helpers and its hosts. Not the shells. */
function parts(app: App): number[] {
  const all = ps()
  const main = app.electron.process().pid!
  const pids = [main, ...app.hostPids()]
  for (let i = 0; i < pids.length; i++) if (!app.hostPids().includes(pids[i]!)) pids.push(...all.filter((r) => Number(r[1]) === pids[i]).map((r) => Number(r[0])).filter((p) => !pids.includes(p)))
  return pids
}
const cpu = (pids: number[]) => ps().filter((r) => pids.includes(Number(r[0]))).reduce((s, r) => s + secs(r[3]!), 0)
const mem = (pids: number[]) => ps().filter((r) => pids.includes(Number(r[0]))).reduce((s, r) => s + Number(r[2]), 0) / 1024

/** Time from a key press to the picture that shows it. */
async function echoes(app: App, id: string, tries: number): Promise<number[]> {
  await app.page.locator(`.pane[data-pane="${id}"] .xterm-helper-textarea`).focus()
  await app.page.evaluate((i) => {
    const w = window as any
    const t = w.lf.views.get(i).term
    w.times = []
    let at = 0
    let x = 0
    window.addEventListener('keydown', () => ((at = performance.now()), (x = t.buffer.active.cursorX)), true)
    t.onRender(() => {
      if (!at || t.buffer.active.cursorX === x) return
      const was = at
      at = 0
      requestAnimationFrame(() => w.times.push(performance.now() - was))
    })
  }, id)
  for (let i = 0; i < tries; i++) {
    await app.page.keyboard.press(i % 40 === 39 ? 'Backspace' : 'abcdefghij'[i % 10]!)
    await sleep(35)
  }
  await sleep(150)
  return ((await app.page.evaluate(() => (window as any).times)) as number[]).sort((a, b) => a - b)
}

test('typing stays instant with four on screen and six busy behind', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push(await app.shell(app.dir('blog')))
  for (let i = 0; i < 6; i++) {
    const id = await app.shell(app.dir('importer'), 'bg')
    await app.page.evaluate((x) => (window as any).letfly.write(x, 'while :; do ls -la /usr/bin | head -200; sleep 0.05; done\r'), id)
  }
  await sleep(500)
  const t = await echoes(app, ids[3]!, 100)
  const [mid, worst] = [t[Math.floor(t.length / 2)]!, t.at(-1)!]
  const ok = t.length >= 95 && mid <= 30 && worst <= 60
  keep('Key press to screen', '30 ms typical, 60 ms at worst', `${mid.toFixed(0)} ms typical, ${worst.toFixed(0)} ms at worst, ${t.length} tries`, ok)
  expect(t.length).toBeGreaterThanOrEqual(95)
  expect(mid).toBeLessThanOrEqual(30)
  expect(worst).toBeLessThanOrEqual(60)
})

test('a terminal printing without end harms nothing', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.home)
  const loud = await app.shell(app.home, 'bg')
  await app.page.evaluate((x) => (window as any).letfly.write(x, 'yes\r'), loud)
  await sleep(4000)
  const m1 = mem(parts(app))
  const t = await echoes(app, a, 60)
  await sleep(4000)
  const m2 = mem(parts(app))
  // And on screen: other terminals still open, and it can still be stopped.
  await app.page.evaluate((x) => (window as any).lf.toDesk(x), loud)
  await sleep(800)
  const n0 = performance.now()
  await app.shell(app.home)
  const beside = performance.now() - n0
  await app.page.locator(`.pane[data-pane="${loud}"] .xterm-helper-textarea`).focus()
  const t0 = performance.now()
  await app.page.keyboard.press('Control+c')
  await app.page.waitForFunction((x) => !(window as any).lf.get().terms[x].running, loud)
  const stop = performance.now() - t0
  const worst = t.at(-1)!
  const ok = worst < 100 && m2 - m1 < 60 && t.length >= 57 && beside < 2000
  keep('yes in the background', 'stays responsive, memory stops growing', `typing ${worst.toFixed(0)} ms at worst, memory ${m2 - m1 >= 0 ? '+' : ''}${(m2 - m1).toFixed(0)} MB over ${(60 * 0.05 + 4).toFixed(0)} s, new terminal beside it in ${beside.toFixed(0)} ms, Control+C took ${stop.toFixed(0)} ms`, ok)
  expect(ok).toBe(true)
})

test('ten idle terminals cost almost nothing', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  for (let i = 0; i < 10; i++) await app.shell(app.dir('blog'), i < 4 ? 'desk' : 'bg')
  await sleep(3000)
  const pids = parts(app)
  const c1 = cpu(pids)
  await sleep(20_000)
  const share = ((cpu(pids) - c1) / 20) * 100
  keep('Ten idle terminals', 'under 3% of one core', `${share.toFixed(1)}%, ${mem(pids).toFixed(0)} MB in all`, share < 3)
  expect(share).toBeLessThan(3)
})

test('opening again with ten terminals takes under two seconds', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const ids: string[] = []
  for (let i = 0; i < 10; i++) ids.push(await app.shell(app.dir('blog'), i < 4 ? 'desk' : 'bg'))
  for (const id of ids) await app.page.evaluate((x) => (window as any).letfly.write(x, 'seq 1 3000; echo still-here\r'), id)
  await expect.poll(() => app.text(ids[0]!)).toContain('\nstill-here')
  await sleep(500)
  await app.quit()
  await sleep(500)
  const again = new App(app.home, app.data)
  // From nothing running to four terminals you can read.
  const t0 = performance.now()
  await again.open()
  await again.page.waitForFunction((x) => x.every((i) => (window as any).lf.text(i)?.includes('still-here')), ids.slice(0, 4))
  const s = (performance.now() - t0) / 1000
  await again.quit()
  keep('Opening again with ten terminals', 'desk readable in 2 s', `${s.toFixed(2)} s`, s <= 2)
  expect(s).toBeLessThanOrEqual(2)
})

test('200 terminals opened and closed leave nothing behind', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  await app.shell(app.home)
  const pid = app.hostPids()[0]!
  const handles = () => execFileSync('/usr/sbin/lsof', ['-p', String(pid)], { encoding: 'utf8' }).split('\n').filter((l) => /\/dev\/(ptmx|ttys)|KQUEUE|PIPE/.test(l)).length
  const before = handles()
  for (let r = 0; r < 20; r++)
    await app.page.evaluate(async (home) => {
      const w = window as any
      const ids = await Promise.all(Array.from({ length: 10 }, () => w.lf.newTerminal({ cwd: home })))
      while (!ids.every((i: string) => w.lf.get().terms[i]?.ready)) await new Promise((ok) => setTimeout(ok, 20))
      for (const i of ids) w.letfly.closeTerm(i)
      while (ids.some((i: string) => w.lf.get().terms[i])) await new Promise((ok) => setTimeout(ok, 20))
    }, app.home)
  await sleep(500)
  const after = handles()
  keep('200 terminals opened and closed', 'handles back to where they started', `${before} before, ${after} after`, after <= before)
  expect(after).toBeLessThanOrEqual(before)
  expect(await app.page.locator('.pane').count()).toBe(1)
})
