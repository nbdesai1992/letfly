// Ten terminals, left open, with typing in each every minute. `node tests/long/hours.mjs 2`
// It has its own folder and its own window, which stays out of sight.
import { _electron } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const hours = Number(process.argv[2] ?? 2)
const at = resolve(process.argv[3] ?? join('/tmp', `lh-${hours}h`))
const appPath = process.env.LETFLY_APP
if (!appPath) throw new Error('Set LETFLY_APP to the packaged app')
const result = resolve(import.meta.dirname, `../../test-results/hours-${hours}.json`)
const home = join(at, 'home')
const data = join(at, 'data')
mkdirSync(home, { recursive: true })
mkdirSync(data, { recursive: true })
mkdirSync(join(result, '..'), { recursive: true })
writeFileSync(join(home, '.zshrc'), 'PS1="> "\nunsetopt PROMPT_SP\n')

const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', USER: process.env.USER, LOGNAME: process.env.USER, TMPDIR: process.env.TMPDIR, HOME: home, LETFLY_DATA: data, LETFLY_TEST: '1', LETFLY_TEST_HIDE: '1' }
const electron = await _electron.launch({ executablePath: join(appPath, 'Contents/MacOS/Letfly'), env })
const page = await electron.firstWindow()
await page.waitForFunction(() => 'lf' in window)
const ids = []
for (let i = 0; i < 10; i++) {
  const id = await page.evaluate((h) => window.lf.newTerminal({ cwd: h }), home)
  await page.waitForFunction((x) => window.lf.get().terms[x]?.ready, id)
  if (i >= 4) await page.evaluate((x) => window.lf.toBackground(x), id)
  ids.push(id)
}
const pids = await page.evaluate((x) => x.map((i) => window.lf.get().terms[i].pid), ids)
const start = Date.now()
const state = { hours, startedAt: new Date(start).toISOString(), minutes: 0, typed: 0, missed: 0, lost: 0, slowestMs: 0, done: false, ok: true, last: '' }
const save = () => {
  state.last = new Date().toISOString()
  state.ranHours = +((Date.now() - start) / 3_600_000).toFixed(2)
  state.ok = state.missed === 0 && state.lost === 0
  writeFileSync(result, JSON.stringify(state, null, 1))
}
save()
for (let n = 1; Date.now() - start < hours * 3_600_000; n++) {
  for (const [i, id] of ids.entries()) {
    try {
      const now = await page.evaluate((x) => window.lf.get().terms[x]?.pid, id)
      if (now !== pids[i]) {
        state.lost++
        continue
      }
      // Real key presses into the terminal, whether it is on the desk or opened over it.
      await page.evaluate((x) => window.lf.look(x), id)
      await page.waitForFunction((x) => window.lf.views.get(x), id)
      await page.locator(`.pane[data-pane="${id}"] .xterm-helper-textarea`).last().focus()
      const t0 = performance.now()
      await page.keyboard.type(`echo m${n}-$((${n}*2))`)
      await page.keyboard.press('Enter')
      await page.waitForFunction(([x, t]) => window.lf.text(x)?.includes(t), [id, `\nm${n}-${n * 2}`], { timeout: 10_000 })
      state.slowestMs = Math.max(state.slowestMs, Math.round(performance.now() - t0))
      state.typed++
    } catch (e) {
      state.missed++
      state.lastError = String(e).slice(0, 200)
    }
  }
  state.minutes = n
  save()
  await new Promise((r) => setTimeout(r, Math.max(0, start + n * 60_000 - Date.now())))
}
state.done = true
save()
for (const id of ids) await page.evaluate((x) => window.letfly.closeTerm(x), id)
await new Promise((r) => setTimeout(r, 500))
await electron.close()
