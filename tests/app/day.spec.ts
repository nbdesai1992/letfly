import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bounds, dateOf, nextDate, writeEntry, type Entry } from '../../src/core/day'
import { App, expect, test } from './kit'

const today = dateOf(Date.now())
const file = (app: App, date: string): string => join(app.data, 'record', `${date}.jsonl`)
const put = (app: App, date: string, all: Entry[]): void => {
  mkdirSync(join(app.data, 'record'), { recursive: true })
  appendFileSync(file(app, date), all.map(writeEntry).join(''))
}
/** Counts the same file in a different language, written separately from the app's own rules. */
const count = (app: App, date: string, now: number): { waited: number; worked: number } => JSON.parse(execFileSync('/usr/bin/python3', [resolve('scripts/count-day.py'), join(app.data, 'record'), date, String(now)], { encoding: 'utf8' }))

test('6 a day adds up, and a separate count of the same file agrees', async ({ app }) => {
  const d = nextDate(today, -1)
  const at = (h: number, m = 0): number => bounds(d).from + (h * 60 + m) * 60_000
  // The evening before, still going at midnight.
  put(app, nextDate(d, -1), [{ at: at(-1), event: 'asked', terminal: 'n', folder: 'blog' }])
  // A made-up but repeatable day with 12 terminals.
  let seed = 7
  const rand = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const all: Entry[] = [{ at: at(0, 20), event: 'finished', terminal: 'n', folder: 'blog' }, { at: at(1), event: 'away' }, { at: at(7, 30), event: 'here' }, { at: at(12), event: 'away' }, { at: at(12, 45), event: 'here' }]
  for (let i = 0; i < 12; i++) {
    let t = at(8, rand(200))
    const who = { terminal: `t${i}`, folder: ['blog', 'storefront', 'importer'][i % 3]! }
    all.push({ at: t, event: 'started', ...who, ...(i % 4 === 3 ? { from: `t${i - 1}` } : {}) })
    for (const event of ['asked', 'finished', 'read', 'asked', 'needs_you', 'answered', 'finished', 'sent_to_background', 'read', 'asked', 'finished', i % 2 ? 'closed' : 'read'] as const) all.push({ at: (t += (1 + rand(40)) * 60_000 + rand(60) * 1000), event, ...who })
  }
  put(app, d, all.toSorted((a, b) => a.at - b.at))
  await app.open({ width: 1440, height: 900 })
  const { page } = app
  await page.locator('[data-view=day]').click()
  // Some of yesterday's work was never read, so it is still waiting today.
  await expect(page.locator('.when b')).toHaveText('Today')
  await expect(page.locator('.sg.back').first()).toBeVisible()
  await page.locator('[data-day=prev]').click()
  await expect(page.locator('.when b')).toHaveText('Yesterday')
  await expect(page.locator('.day h2')).toHaveText(/^Finished work waited \d+ h \d+ min for you to read it$/)
  const shown = { waited: Number(await page.locator('.day h2').getAttribute('data-waited')), worked: Number(await page.locator('.lead').getAttribute('data-worked')) }
  expect(shown).toEqual(count(app, d, Date.now()))
  expect(shown.waited).toBeGreaterThan(3_600_000)
  await expect(page.locator('.lead')).toContainText('across 13 terminals in 3 folders')
  await expect(page.locator('.tl .j')).toHaveCount(3)
  await expect(page.locator('.tl .l small').first()).toContainText('started from Terminal from')
  expect(await page.evaluate(() => [...document.querySelectorAll('.tr .sg')].every((s) => { const [a, b] = [s.getBoundingClientRect(), s.parentElement!.getBoundingClientRect()]; return a.left >= b.left - 1 && a.right <= b.right + 1 }))).toBe(true)
  await page.locator('.tr .sg.back').first().hover()
  await expect(page.locator('.tip.two')).toContainText('Finished, not read')
  await page.locator('[data-day=file]').click()
  await expect.poll(() => app.opened()).toContain(file(app, d))
  await page.locator('[data-day=prev]').click()
  await expect(page.locator('[data-day=prev]')).toBeDisabled()
  await page.locator('[data-day=next]').click()
  await page.locator('[data-day=next]').click()
  await expect(page.locator('[data-day=next]')).toBeDisabled()
})

test('6 today fills in as you work, and looking at a terminal works over the page', async ({ app }) => {
  app.standIn().save({ roots: [app.dir('blog')] })
  await app.open({ width: 1440, height: 900 })
  const { page } = app
  const a = await app.claude(app.dir('blog/_posts'), 'Fix zebra-quartz')
  await page.locator(`.pane[data-pane="${a}"] [data-act=bg]`).click()
  app.tell(a, { do: 'tool', name: 'Write', inp: { file_path: app.dir('blog/zebra-file.md') } }, { do: 'finish', text: 'zebra done' })
  await app.is(a, 'back')
  await page.locator('[data-view=day]').click()
  await expect(page.locator('.day h2')).toHaveText('Finished work hardly waited for you')
  await expect(page.locator('.tl .j b')).toHaveText('blog')
  // The name comes from the terminal that is open, not from the record.
  await expect(page.locator('.tl .l')).toHaveText('Fix zebra-quartz')
  await page.locator('#next').click()
  await expect(page.locator('#peek .pane')).toHaveAttribute('data-pane', a)
  await expect(page.locator('#day')).toBeVisible()
  await app.front(true)
  await app.is(a, 'read')
  await page.keyboard.press('Meta+KeyW')
  const text = readFileSync(file(app, today), 'utf8')
  expect(text.trim().split('\n').map((l) => JSON.parse(l).event)).toEqual(['started', 'asked', 'sent_to_background', 'finished', 'read'])
  expect(text).not.toMatch(/zebra|_posts|Fix/)
  await expect(page.locator('.rec pre')).toContainText('"event":"read"')
  // Turned off, nothing more is written.
  await page.keyboard.press('Meta+Comma')
  await page.locator('#s-record').uncheck()
  await page.locator('#sheet .hi').click()
  await page.waitForTimeout(150)
  await app.shell(app.dir('blog'))
  expect(readFileSync(file(app, today), 'utf8')).toBe(text)
})

test('a damaged record, or none, is still a page', async ({ app }) => {
  mkdirSync(join(app.data, 'record'), { recursive: true })
  writeFileSync(file(app, today), 'not json\n{"at":"never"}\n\u0000\n')
  await app.open({ width: 1440, height: 900 })
  await app.page.locator('[data-view=day]').click()
  await expect(app.page.locator('.day h2')).toHaveText('Nothing yet today')
})
