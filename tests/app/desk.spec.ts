import { expect, test, type App } from './kit'

/** Four on the desk, two behind. The names in brackets are the mockup's checks. */
async function six(app: App) {
  app.save({ roots: [app.dir('importer'), app.dir('storefront')] })
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  const b = await app.shell(app.dir('storefront'))
  const c = await app.shell(app.dir('blog'))
  const d = await app.shell(app.home)
  const x = await app.shell(app.dir('blog/_posts'))
  await app.page.locator('[data-act=close]').click()
  const y = await app.shell(app.dir('storefront/notes'))
  await app.page.locator('[data-act=close]').click()
  return { a, b, c, d, x, y }
}

test('1 two by two, and a full desk asks before anyone moves', async ({ app }) => {
  const { a, b, c, d, x, y } = await six(app)
  await expect.poll(() => app.desk()).toBe(`${a}/${d} | ${b}/${c}`)
  expect(await app.bg()).toEqual([y, x])
  // Looking at a background terminal leaves the desk alone.
  await app.page.locator(`.row[data-id="${x}"]`).click()
  await expect(app.page.locator('#peek .pane')).toHaveAttribute('data-pane', x)
  expect(await app.desk()).toBe(`${a}/${d} | ${b}/${c}`)
  await app.page.locator('#peek [data-act=desk]').click()
  await expect(app.page.locator('.pick')).toHaveCount(4)
  expect(await app.desk()).toBe(`${a}/${d} | ${b}/${c}`)
  await app.page.locator(`[data-pick="${d}"]`).click()
  await expect.poll(() => app.desk()).toBe(`${a}/${x} | ${b}/${c}`)
  expect(await app.bg()).toContain(d)
  for (const s of await app.page.locator('.sp').all()) await expect(s).toBeDisabled()
})

test('1 clear idle lists them first, and never touches a busy one', async ({ app }) => {
  const { d, x, y } = await six(app)
  await app.page.locator(`.row[data-id="${x}"]`).click()
  await app.run(x, 'sleep 60')
  await expect(app.page.locator(`.row[data-id="${x}"]`)).toHaveAttribute('data-st', 'work')
  await app.page.locator('#peek [data-act=close]').click()
  await app.page.locator('#tidy').click()
  await expect(app.page.locator('#sheet li')).toHaveText(['notes'])
  await app.page.locator('#sheet .hi').click()
  await expect.poll(() => app.bg()).toEqual([x])
  expect(await app.desk()).toContain(d)
  expect(y).toBeTruthy()
})

test('2 to background keeps running, and nothing comes back by itself', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  const b = await app.shell(app.dir('blog'))
  await app.run(a, 'for i in 1 2 3 4 5 6 7 8; do echo tick$i; sleep 0.1; done; echo all-done')
  await app.page.locator(`[data-pane="${a}"] [data-act=bg]`).click()
  await expect.poll(() => app.desk()).toBe(b)
  expect((await app.bg())[0]).toBe(a)
  await expect(app.page.locator(`.row[data-id="${a}"]`)).toHaveAttribute('data-st', 'idle', { timeout: 5000 })
  expect(await app.desk()).toBe(b)
  await app.page.locator(`.row[data-id="${a}"]`).click()
  await expect.poll(() => app.text(a)).toContain('tick8\nall-done')
})

test('2 dragging splits to any edge, swaps in the middle, and never makes five', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const w = await app.shell(app.dir('importer'))
  const [p, q, r, s] = [await app.shell(app.dir('blog'), 'bg'), await app.shell(app.dir('storefront'), 'bg'), await app.shell(app.home, 'bg'), await app.shell(app.dir('blog/assets'), 'bg')]
  const row = (id: string) => `.row[data-id="${id}"]`
  const pane = (id: string) => `#stage .pane[data-pane="${id}"]`
  await app.drag(row(p), pane(w), 0.92, 0.5, () => expect(app.page.locator('.drop')).toHaveText('Put on the right'))
  expect(await app.desk()).toBe(`${w} | ${p}`)
  await app.drag(row(q), pane(w), 0.5, 0.92)
  expect(await app.desk()).toBe(`${w}/${q} | ${p}`)
  await app.drag(row(r), pane(p), 0.5, 0.06)
  expect(await app.desk()).toBe(`${w}/${q} | ${r}/${p}`)
  await app.drag(`.ph[data-id="${r}"]`, pane(w), 0.5, 0.5, () => expect(app.page.locator('.drop')).toHaveText('Swap places'))
  expect(await app.desk()).toBe(`${r}/${q} | ${w}/${p}`)
  await app.drag(row(s), pane(q), 0.5, 0.5, () => expect(app.page.locator('.drop')).toContainText('goes to the background'))
  expect(await app.desk()).toBe(`${r}/${s} | ${w}/${p}`)
  expect(await app.bg()).toEqual([q])
  await app.drag(`.ph[data-id="${p}"]`, '[data-sec=bg] .sh', 0.5, 0.5)
  expect(await app.desk()).toBe(`${r}/${s} | ${w}`)
  await app.page.locator(`[data-pane="${w}"] [data-act=split]`).click()
  await expect.poll(() => app.desk()).toMatch(new RegExp(`^${r}/${s} \\| ${w}/t`))
  // Every terminal survived being moved around, with what it had on screen.
  for (const id of [w, r, s]) expect(await app.text(id)).toContain('>')
})

test('2 the dividers resize, and the terminals refit', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  await app.shell(app.dir('blog'))
  const width = () => app.page.evaluate(() => document.querySelector('.col')!.getBoundingClientRect().width)
  const cols = () => app.page.evaluate((i) => (window as any).lf.views.get(i).term.cols as number, a)
  const w0 = await width()
  const c0 = await cols()
  const g = (await app.page.locator('.gut.v').boundingBox())!
  await app.page.mouse.move(g.x + 1, g.y + 200)
  await app.page.mouse.down()
  await app.page.mouse.move(g.x + 161, g.y + 200, { steps: 4 })
  await app.page.mouse.up()
  expect(await width()).toBeGreaterThan(w0 + 140)
  await expect.poll(cols).toBeGreaterThan(c0 + 10)
  await app.run(a, 'stty size')
  await expect.poll(async () => (await app.text(a)).match(/\n\d+ (\d+)/)?.[1]).toBe(String(await cols()))
})

test('moving a terminal never redraws it from nothing', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  const b = await app.shell(app.dir('blog'), 'bg')
  await app.page.evaluate((i) => ((window as any).kept = (window as any).lf.views.get(i)), a)
  await app.drag(`.row[data-id="${b}"]`, `.pane[data-pane="${a}"]`, 0.05, 0.5)
  await app.drag(`.ph[data-id="${a}"]`, `.pane[data-pane="${b}"]`, 0.5, 0.5)
  expect(await app.page.evaluate((i) => (window as any).kept === (window as any).lf.views.get(i), a)).toBe(true)
  // Only what is on screen is drawn.
  await app.page.locator(`[data-pane="${b}"] [data-act=bg]`).click()
  await expect.poll(() => app.page.evaluate(() => (window as any).lf.views.size)).toBe(1)
})

test('closing a terminal while it is still being drawn is harmless', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  for (let r = 0; r < 4; r++)
    await app.page.evaluate(async (home) => {
      const w = window as any
      const ids = await Promise.all(Array.from({ length: 6 }, () => w.lf.newTerminal({ cwd: home })))
      for (const i of ids) w.letfly.closeTerm(i)
      while (ids.some((i: string) => w.lf.get().terms[i])) await new Promise((ok) => setTimeout(ok, 5))
    }, app.home)
  expect(await app.desk()).toBe('')
})

test('two terminals in one folder can be told apart', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('blog'))
  const b = await app.shell(app.dir('blog'))
  const under = (id: string) => app.page.locator(`.pane[data-pane="${id}"] .tk`)
  await expect(under(a)).toHaveText('zsh')
  await expect(under(b)).toHaveText('zsh (2)')
  await app.run(a, 'ls assets')
  await expect(under(a)).toHaveText('ls assets')
  await expect(under(b)).toHaveText('zsh')
})

test('shortcuts work, and keys that belong to programs reach them', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  const kb = app.page.keyboard
  await kb.press('Meta+Backslash')
  await expect.poll(async () => (await app.desk()).split(' | ').length).toBe(2)
  const second = (await app.desk()).split(' | ')[1]!
  await kb.press('Meta+1')
  await expect(app.page.locator('.pane.focus')).toHaveAttribute('data-pane', a)
  await kb.press('Meta+2')
  await expect(app.page.locator('.pane.focus')).toHaveAttribute('data-pane', second)
  await kb.press('Meta+Shift+KeyB')
  await expect.poll(() => app.desk()).toBe(a)
  await kb.press('Meta+KeyB')
  await expect(app.page.locator('#side')).toHaveCount(0)
  await kb.press('Meta+Shift+KeyE')
  await expect(app.page.locator('#ex')).toBeVisible()
  await kb.press('Control+Shift+Backquote')
  await expect.poll(async () => (await app.desk()).split(/ \| |\//).length).toBe(2)
  await kb.press('Meta+Comma')
  await expect(app.page.locator('#sheet h2')).toHaveText('Settings')
  await app.page.locator('#sheet .hi').click()
  // A program sees every other key, Esc and Control keys included.
  await app.run(a, `python3 -c "
import sys,tty,termios
f=sys.stdin.fileno();o=termios.tcgetattr(f);tty.setraw(f);print('ready',end='\\r\\n',flush=True)
b=b''
while not b.endswith(b'q'): b+=sys.stdin.buffer.raw.read(9)
termios.tcsetattr(f,termios.TCSADRAIN,o);print('got',b.hex())"`)
  await expect.poll(() => app.text(a)).toContain('\nready')
  for (const k of ['Escape', 'Control+b', 'Control+j', 'Control+Backslash', 'Control+k', 'Alt+b', 'Shift+Enter', 'q']) await kb.press(k)
  await expect.poll(() => app.text(a)).toContain('got 1b020a1c0b1b621b0d71')
})

test('Esc reaches a terminal opened over the desk', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  await app.shell(app.home)
  const b = await app.shell(app.dir('blog'), 'bg')
  await app.page.locator(`.row[data-id="${b}"]`).click()
  await app.run(b, 'read -s -k 1 x; [[ $x == $\'\\e\' ]] && echo "saw esc"')
  await app.page.waitForTimeout(150)
  await app.page.keyboard.press('Escape')
  await expect.poll(() => app.text(b)).toContain('\nsaw esc')
  await expect(app.page.locator('#peek .pane')).toBeVisible()
  await app.page.keyboard.press('Meta+KeyW')
  await expect(app.page.locator('#peek')).toHaveCount(0)
})

test('closing asks only when something is running', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('importer'))
  const b = await app.shell(app.dir('blog'))
  await app.run(a, 'sleep 60')
  await expect(app.page.locator(`.row[data-id="${a}"]`)).toHaveAttribute('data-st', 'work')
  await app.page.locator(`.row[data-id="${b}"]`).click({ button: 'right' })
  await app.page.locator('[data-m=tclose]').click()
  await expect.poll(() => app.desk()).toBe(a)
  await app.page.locator(`.row[data-id="${a}"]`).click({ button: 'right' })
  await app.page.locator('[data-m=tclose]').click()
  await expect(app.page.locator('#sheet')).toContainText('sleep 60 is still running')
  await app.page.locator('[data-x]').click()
  expect(await app.desk()).toBe(a)
  await app.page.locator(`.row[data-id="${a}"]`).click({ button: 'right' })
  await app.page.locator('[data-m=tclose]').click()
  await app.page.locator('#sheet .hi').click()
  await expect.poll(() => app.desk()).toBe('')
  await expect(app.page.locator('.empty')).toBeVisible()
})
