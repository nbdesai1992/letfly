// Ten terminals, left open, with typing in each every minute. `node tests/long/hours.mjs 2`
// It has its own folder and its own window, which stays out of sight.
// Only time the Mac is awake counts. If a sleep cuts our remote control off, the app is
// opened again and must still have the same shells. An app that died by itself is a failure.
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = { hours, startedAt: new Date().toISOString(), minutes: 0, typed: 0, missed: 0, lost: 0, crashes: 0, reopened: 0, sleeps: 0, sleptMinutes: 0, slowestMs: 0, done: false, ok: true, last: '' }

// A tick that comes late means the Mac slept. That time does not count.
let awake = 0
let tick = Date.now()
setInterval(() => {
  const gap = Date.now() - tick
  tick = Date.now()
  awake += Math.min(gap, 5000)
  if (gap > 30_000) {
    state.sleeps++
    state.sleptMinutes = Math.round(state.sleptMinutes + gap / 60_000)
  }
}, 1000)

const save = () => {
  state.last = new Date().toISOString()
  state.ranHours = +(awake / 3_600_000).toFixed(2)
  state.ok = state.missed === 0 && state.lost === 0 && state.crashes === 0
  writeFileSync(result, JSON.stringify(state, null, 1))
}

let electron
let page
let appPid
async function open() {
  electron = await _electron.launch({ executablePath: join(appPath, 'Contents/MacOS/Letfly'), env })
  appPid = electron.process().pid
  page = await electron.firstWindow()
  await page.waitForFunction(() => 'lf' in window)
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function reopen() {
  // Told apart here, before we touch anything: did the app die, or did we only lose touch with it?
  if (alive(appPid)) {
    state.reopened++
    process.kill(appPid, 'SIGTERM')
    for (let i = 0; i < 100 && alive(appPid); i++) await sleep(100)
  } else state.crashes++
  await open()
}

await open()
const ids = []
for (let i = 0; i < 10; i++) {
  const id = await page.evaluate((h) => window.lf.newTerminal({ cwd: h }), home)
  await page.waitForFunction((x) => window.lf.get().terms[x]?.ready, id)
  if (i >= 4) await page.evaluate((x) => window.lf.toBackground(x), id)
  ids.push(id)
}
const pids = await page.evaluate((x) => x.map((i) => window.lf.get().terms[i].pid), ids)
save()

/** Real key presses into the terminal, whether it is on the desk or opened over it. */
async function type(id, n) {
  await page.evaluate((x) => window.lf.look(x), id)
  await page.waitForFunction((x) => window.lf.views.get(x), id)
  await page.locator(`.pane[data-pane="${id}"] .xterm-helper-textarea`).last().focus()
  const t0 = performance.now()
  await page.keyboard.press('Control+u')
  await page.keyboard.type(`echo m${n}-$((${n}*2))`)
  await page.keyboard.press('Enter')
  await page.waitForFunction(([x, t]) => window.lf.text(x)?.includes(t), [id, `\nm${n}-${n * 2}`], { timeout: 10_000 })
  return Math.round(performance.now() - t0)
}

for (let n = 1; awake < hours * 3_600_000; n++) {
  for (const [i, id] of ids.entries()) {
    for (let attempt = 1; ; attempt++) {
      const slept = state.sleeps
      try {
        const now = await page.evaluate((x) => window.lf.get().terms[x]?.pid, id)
        if (now !== pids[i]) state.lost++
        else {
          state.slowestMs = Math.max(state.slowestMs, await type(id, n))
          state.typed++
        }
        break
      } catch (e) {
        state.lastError = String(e).slice(0, 200)
        const cut = /closed|disconnected|crashed/i.test(String(e))
        // One more try, and only if we lost touch or the Mac slept meanwhile. Otherwise it was dropped.
        await sleep(1500)
        if (attempt > 1 || !(cut || state.sleeps > slept)) {
          state.missed++
          break
        }
        if (cut) await reopen()
      }
    }
  }
  state.minutes = n
  save()
  while (awake < n * 60_000) await sleep(500)
}
state.done = true
save()
for (const id of ids) await page.evaluate((x) => window.letfly.closeTerm(x), id)
await sleep(500)
await electron.close()
process.exit(0)
