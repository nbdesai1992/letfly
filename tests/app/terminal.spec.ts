import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type App } from './kit'

/** What people leave a terminal over. Each has a check here. */
const RAW = `import sys,tty,termios,os
f=sys.stdin.fileno();o=termios.tcgetattr(f);tty.setraw(f)
os.write(1,sys.argv[1].encode().decode('unicode_escape').encode('latin1'))
os.write(1,b'ready'+sys.argv[2].encode()+b'\\r\\n');b=b''
while not b.endswith(b'~~'): b+=os.read(f,1000)
termios.tcsetattr(f,termios.TCSADRAIN,o);print('got',repr(b[:-2].decode()))
`
async function one(app: App): Promise<string> {
  writeFileSync(join(app.home, 'raw.py'), RAW)
  await app.open({ width: 1440, height: 900 })
  return app.shell(app.home)
}
let rawCount = 0
async function raw(app: App, id: string, before = ''): Promise<{ end: () => Promise<string> }> {
  // A new word each time, so an old one still on screen is never mistaken for it.
  const n = ++rawCount
  await app.run(id, `clear; python3 raw.py '${before}' ${n}`)
  await expect.poll(() => app.text(id)).toContain(`ready${n}`)
  return {
    end: async () => {
      await app.type(id, '~~')
      await expect.poll(() => app.text(id)).toContain('\ngot ')
      return (await app.text(id)).split('\ngot ')[1]!.split('\n')[0]!
    }
  }
}
const area = (id: string) => `.pane[data-pane="${id}"] .xterm-helper-textarea`

/** Paste without going near the real clipboard. */
const paste = (app: App, id: string, text: string | null, image = false) =>
  app.page.evaluate(([sel, t, img]) => {
    const d = new DataTransfer()
    if (t !== null) d.setData('text/plain', t as string)
    if (img) d.items.add(new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' }))
    document.querySelector(sel as string)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
  }, [area(id), text, image] as const)

test('copy, paste, and paste of several lines', async ({ app }) => {
  const id = await one(app)
  await app.run(id, 'echo copy-this-text')
  await expect.poll(() => app.text(id)).toContain('\ncopy-this-text')
  const copied = await app.page.evaluate(([i, sel]) => {
    const t = (window as any).lf.views.get(i).term
    const b = t.buffer.active
    for (let y = 0; y < b.length; y++) if (b.getLine(y).translateToString(true) === 'copy-this-text') t.select(0, y, 14)
    const d = new DataTransfer()
    document.querySelector(sel!)!.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true }))
    return d.getData('text/plain')
  }, [id, area(id)])
  expect(copied).toBe('copy-this-text')
  await paste(app, id, 'echo one\necho two')
  // A shell that supports it holds pasted lines instead of running them.
  await app.page.waitForTimeout(150)
  expect(await app.text(id)).not.toContain('\none\n')
  await app.page.keyboard.press('Enter')
  await expect.poll(() => app.text(id)).toContain('\none\ntwo')
})

test('a paste cannot end itself early and run something', async ({ app }) => {
  const id = await one(app)
  await paste(app, id, 'harmless\x1b[201~; touch gotcha\r\x1b[200~')
  await app.page.waitForTimeout(400)
  expect(existsSync(join(app.home, 'gotcha'))).toBe(false)
  expect(await app.text(id)).toContain('harmless[201~; touch gotcha')
  await app.page.keyboard.press('Control+c')
})

test('a pasted screenshot is handed to the program to read', async ({ app }) => {
  const id = await one(app)
  const r = await raw(app, id)
  await paste(app, id, null, true)
  expect(await r.end()).toBe(String.raw`'\x16'`)
})

test('dropped files become their paths, whatever they are', async ({ app }) => {
  const id = await one(app)
  const files = [join(app.home, 'a photo (1).png'), join(app.home, 'page.html'), join(app.home, "it's é.md")]
  for (const f of files) writeFileSync(f, 'x')
  const r = await raw(app, id)
  const b = (await app.page.locator(`.pane[data-pane="${id}"] .screen`).boundingBox())!
  const cdp = await app.page.context().newCDPSession(app.page)
  const at = { x: b.x + 200, y: b.y + 200, data: { items: [], files, dragOperationsMask: 1 } }
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at })
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at })
  await expect(app.page.locator('.screen.over')).toHaveCount(1)
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at })
  const h = app.home
  expect(await r.end()).toBe(JSON.stringify(`${h}/a\\ photo\\ \\(1\\).png ${h}/page.html ${h}/it\\'s\\ é.md `))
  await expect(app.page.locator('.screen.over')).toHaveCount(0)
  expect(await app.page.locator('#win').count()).toBe(1)
})

test('find, clear and text size', async ({ app }) => {
  const id = await one(app)
  await app.run(id, 'for i in {1..200}; do echo "row $i"; done; echo needle; for i in {1..100}; do echo "tail $i"; done')
  await expect.poll(() => app.text(id)).toContain('tail 100')
  await app.page.keyboard.press('Meta+KeyF')
  await app.page.keyboard.type('needle')
  await expect.poll(() => app.page.evaluate((i) => (window as any).lf.views.get(i).term.getSelection(), id)).toBe('needle')
  await app.page.keyboard.press('Escape')
  await expect(app.page.locator('.find')).toHaveCount(0)
  await app.page.keyboard.press('Meta+KeyK')
  await expect.poll(() => app.text(id)).not.toContain('row 5')
  // Cleared for good, not just on this screen.
  await app.page.evaluate((i) => (window as any).lf.toBackground(i), id)
  await app.page.evaluate((i) => (window as any).lf.toDesk(i), id)
  await app.page.waitForTimeout(300)
  expect(await app.text(id)).not.toContain('row 5')
  const cols = () => app.page.evaluate((i) => (window as any).lf.views.get(i).term.cols as number, id)
  const was = await cols()
  for (let i = 0; i < 4; i++) await app.page.keyboard.press('Meta+Equal')
  await expect.poll(cols).toBeLessThan(was - 15)
  await app.page.keyboard.press('Meta+Digit0')
  await expect.poll(cols).toBe(was)
})

test('links open with Command, and only then', async ({ app }) => {
  const id = await one(app)
  await app.run(id, `clear; echo https://example.com/page; printf '\\e]8;;https://example.com/hidden\\e\\\\words\\e]8;;\\e\\\\\\n'`)
  await expect.poll(() => app.text(id)).toContain('\nwords\n')
  const opened = () => app.electron.evaluate(() => (globalThis as any).letflyOpened as string[])
  const spot = async (text: string) => app.page.evaluate(([i, t]) => {
    const v = (window as any).lf.views.get(i)
    const b = v.term.buffer.active
    let y = 0
    while (b.getLine(b.viewportY + y).translateToString(true) !== t) y++
    const r = v.root.querySelector('.xterm-screen').getBoundingClientRect()
    return { x: r.left + 24, y: r.top + ((y + 0.5) * r.height) / v.term.rows }
  }, [id, text])
  for (const [text, url] of [['https://example.com/page', 'https://example.com/page'], ['words', 'https://example.com/hidden']] as const) {
    const p = await spot(text)
    await app.page.mouse.move(p.x - 4, p.y)
    await app.page.mouse.move(p.x, p.y)
    await app.page.waitForTimeout(80)
    const n = (await opened()).length
    await app.page.mouse.click(p.x, p.y)
    expect(await opened()).toHaveLength(n)
    await app.page.keyboard.down('Meta')
    await app.page.mouse.click(p.x, p.y)
    await app.page.keyboard.up('Meta')
    await expect.poll(async () => (await opened()).at(-1)).toBe(url)
  }
})

test('a link that says one address and goes to another asks first', async ({ app }) => {
  const id = await one(app)
  await app.run(id, `clear; printf '\\e]8;;https://evil.example/login\\e\\\\https://github.com/login\\e]8;;\\e\\\\\\n'`)
  await expect.poll(() => app.text(id)).toContain('github.com/login\n')
  const p = await app.page.evaluate((i) => {
    const r = (window as any).lf.views.get(i).root.querySelector('.xterm-screen').getBoundingClientRect()
    return { x: r.left + 60, y: r.top + 8 }
  }, id)
  await app.page.mouse.move(p.x - 8, p.y)
  await app.page.mouse.move(p.x, p.y)
  await expect.poll(() => app.page.evaluate((i) => (window as any).lf.views.get(i).root.title, id)).toBe('https://evil.example/login')
  await app.page.keyboard.down('Meta')
  await app.page.mouse.click(p.x, p.y)
  await app.page.keyboard.up('Meta')
  await expect(app.page.locator('#sheet')).toContainText('It says https://github.com/login, and goes to evil.example.')
  expect(await app.opened()).toEqual([])
  await app.page.locator('#sheet [data-x]').click()
  expect(await app.opened()).toEqual([])
})

test('the mouse works in programs that use it', async ({ app }) => {
  const id = await one(app)
  const r = await raw(app, id, '\\x1b[?1000h\\x1b[?1006h')
  const b = (await app.page.locator(`.pane[data-pane="${id}"] .xterm-screen`).boundingBox())!
  await app.page.mouse.click(b.x + 5, b.y + 30)
  expect(await r.end()).toMatch(/^'\\x1b\[<0;1;2M\\x1b\[<0;1;2m'$/)
})

test('emoji, accents, Japanese typing, and Option as you choose', async ({ app }) => {
  const id = await one(app)
  await app.run(id, `clear; echo 'é ü 日本語 👩‍💻 🎯|'`)
  await expect.poll(() => app.text(id)).toContain('é ü 日本語 👩‍💻 🎯|')
  let r = await raw(app, id)
  const cdp = await app.page.context().newCDPSession(app.page)
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  await cdp.send('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: '日本' })
  await app.page.waitForTimeout(60)
  await app.page.keyboard.press('Alt+KeyF')
  expect(await r.end()).toBe(String.raw`'日本\x1bf'`)
  await app.page.keyboard.press('Meta+Comma')
  await app.page.locator('#s-meta').uncheck()
  await app.page.locator('#sheet .hi').click()
  r = await raw(app, id)
  await app.page.locator(area(id)).dispatchEvent('keydown', { key: 'ƒ', code: 'KeyF', altKey: true, keyCode: 70, bubbles: true })
  await app.page.locator(area(id)).dispatchEvent('keypress', { key: 'ƒ', charCode: 402, keyCode: 402, altKey: true, bubbles: true })
  expect(await r.end()).not.toContain('x1bf')
})

test('ten thousand lines of scrollback, still there after a trip to the background', async ({ app }) => {
  const id = await one(app)
  await app.run(id, 'seq 1 12000')
  await expect.poll(() => app.text(id), { timeout: 15_000 }).toContain('\n12000\n')
  const first = async () => Number((await app.text(id)).split('\n').find((l) => /^\d+$/.test(l)))
  expect(await first()).toBeLessThan(2100)
  await app.page.evaluate((i) => (window as any).lf.toBackground(i), id)
  await app.page.evaluate((i) => (window as any).lf.toDesk(i), id)
  await expect.poll(() => app.text(id), { timeout: 15_000 }).toContain('\n12000\n')
  expect(await first()).toBeLessThan(2100)
})

test('a program that asks about the terminal gets one answer, with the window open', async ({ app }) => {
  const id = await one(app)
  const r = await raw(app, id, '\\x1b[c\\x1b[6n\\x1b]11;?\\x07\\x1b[?2026$p\\x1b[>0q')
  await app.page.waitForTimeout(400)
  const got = await r.end()
  expect(got.match(/\\x1b\[\?[\d;]+c/g)).toHaveLength(1)
  expect(got.match(/\\x1b\[\d+;\d+R/g)).toHaveLength(1)
  expect(got.match(/\]11;rgb:/g)).toHaveLength(1)
  expect(got.match(/\?2026;/g)).toHaveLength(1)
})

test('9 a terminal is named by its folder, and follows cd', async ({ app }) => {
  const id = await one(app)
  const name = app.page.locator(`.row[data-id="${id}"] .n`)
  await expect(name).toHaveText('~')
  await app.run(id, 'cd code/blog/_posts')
  await expect(name).toHaveText('_posts')
  await app.run(id, 'cd ..')
  await expect(name).toHaveText('blog')
  await app.run(id, 'cd /')
  await expect(name).toHaveText('/')
})

test('the New Terminal form starts Claude Code or a shell, with a first message', async ({ app }) => {
  const id = await one(app)
  // A stand-in for claude that shows what it was given.
  await app.run(id, `mkdir -p ~/.local/bin; printf '#!/bin/sh\\nfor a; do echo "[$a]"; done; sleep 60\\n' > ~/.local/bin/claude; chmod +x ~/.local/bin/claude; echo 'export PATH=$HOME/.local/bin:$PATH' >> ~/.zshrc`)
  await app.page.locator('#newterm').click()
  await app.page.locator('#nm').fill("Fix the typo\nin what's there")
  await app.page.locator('#sheet .hi').click()
  await expect(app.page.locator('.pane')).toHaveCount(2)
  const made = (await app.state((s) => Object.keys(s.terms))).find((x) => x !== id)!
  await expect.poll(() => app.text(made)).toContain("[Fix the typo\nin what's there]")
  await expect.poll(() => app.text(made)).toContain('[--settings]')
  await expect(app.page.locator(`.row[data-id="${made}"]`)).toHaveAttribute('data-st', 'work')
  await app.page.keyboard.press('Meta+KeyN')
  await app.page.locator('input[value=s]').check()
  await expect(app.page.locator('#nm')).toHaveCount(0)
  await app.page.locator('#sheet .hi').click()
  await expect(app.page.locator('.pane')).toHaveCount(3)
})
