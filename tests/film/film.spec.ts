import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bounds, dateOf, writeEntry } from '../../src/core/day'
import { expect, test, type App } from '../app/kit'

/**
 * Takes the pictures in the README. The app is the real one. The projects are made up, and the conversations
 * are scripted: a small stand-in says the lines below where Claude Code would be. `npm run film`
 */
const out = 'test-results/film'
/** The stand-in, speaking a little more like a person. */
const nicer = `
def tool(name, inp, result='ok', bad=False, quiet=False, say=''):
    i = 'toolu_' + uuid.uuid4().hex[:8]
    write({'type': 'assistant', 'message': {'content': [{'type': 'tool_use', 'id': i, 'name': name, 'input': inp}]}})
    write({'type': 'user', 'message': {'content': [{'type': 'tool_result', 'tool_use_id': i, 'content': result, 'is_error': bad}]}, 'toolUseResult': {}})
    out('  \\x1b[38;5;245m' + say + '\\x1b[0m')
    event('PostToolUseFailure' if bad else 'PostToolUse', tool_name=name, tool_input=inp)
def finish(text='Done.', left=()):
    write({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': text}]}}); out('\\n' + text + '\\n'); os.write(1, b'\\x1b[38;5;110m>\\x1b[0m ')
    write({'type': 'system', 'subtype': 'turn_duration', 'durationMs': 1})
    event('Stop', stop_hook_active=False, last_assistant_message=text, background_tasks=list(left), session_crons=[])
`
type Say = [name: string, inp: Record<string, unknown>, say: string, result?: string]

test('film', async ({ app }) => {
  test.setTimeout(180_000)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const put = (p: string, text: string): void => {
    mkdirSync(app.dir(join(p, '..')), { recursive: true })
    writeFileSync(app.dir(p), text)
  }
  put('storefront/src/pricing.js', '/** What a team pays each month. The first three seats are free. */\nexport function monthly(seats, price = 8) {\n  return Math.max(0, seats - 3) * price\n}\n')
  put('storefront/pages/pricing.md', '# Pricing\n\nStart free. Pay when your team grows.\n\n| Seats | A month |\n|---|---|\n| 1 to 3 | Free |\n| 5 | $16 |\n| 10 | $56 |\n\n## What is included\n\n- Every feature, on every plan\n- **Unlimited** products\n- Email support within a day\n\n- [x] Pricing page\n- [ ] Yearly plan\n')
  put('storefront/dev', "#!/bin/sh\necho\necho '  Ready on http://localhost:4000'\necho\nsleep 600\n")
  chmodSync(app.dir('storefront/dev'), 0o755)
  put('importer/schedule.py', 'from datetime import datetime\n')
  put('reader-survey/answers.csv', 'reader,asked for\n100,export to CSV\n')
  // A made-up day to look back on.
  const day = dateOf(Date.now() - 86_400_000)
  const at = (m: number): number => bounds(day).from + (9 * 60 + m) * 60_000
  const log: Record<string, [string, [string, number][]]> = {
    a: ['storefront', [['asked', 65], ['finished', 80], ['read', 86], ['asked', 86], ['finished', 98], ['asked', 150], ['finished', 292], ['read', 314], ['closed', 316]]],
    b: ['storefront', [['asked', 100], ['needs_you', 118], ['answered', 131], ['finished', 140], ['read', 152], ['asked', 298], ['done', 330]]],
    c: ['reader-survey', [['asked', 35], ['finished', 70], ['read', 128], ['closed', 314]]],
    d: ['reader-survey', [['asked', 160], ['finished', 185], ['read', 190], ['asked', 190], ['finished', 252], ['read', 314], ['closed', 335]]],
    e: ['importer', [['asked', 240], ['finished', 262], ['asked', 309], ['done', 340]]]
  }
  mkdirSync(join(app.data, 'record'), { recursive: true })
  writeFileSync(join(app.data, 'record', `${day}.jsonl`), Object.entries(log).flatMap(([terminal, [folder, all]]) => all.map(([event, m]) => ({ at: at(m), event: event as 'asked', terminal, folder, ...(terminal === 'b' ? { from: 'a' } : {}) }))).toSorted((x, y) => x.at - y.at).map(writeEntry).join(''))

  writeFileSync(join(app.home, '.zshrc'), "PS1='%F{110}%1~%f > '\nunsetopt PROMPT_SP\n")
  app.standIn().save({ roots: ['storefront', 'importer', 'reader-survey'].map((f) => app.dir(f)), open: [app.dir('storefront'), app.dir('storefront/pages')], side: 'terms' })
  await app.open({ width: 1440, height: 900 })
  await app.front(true)
  const { page } = app
  await page.addStyleTag({ content: '#pointer{position:fixed;z-index:99;left:760px;top:520px;pointer-events:none;filter:drop-shadow(0 1px 2px #0008)}' })
  await page.evaluate(() => {
    const c = document.createElement('div')
    c.id = 'pointer'
    c.innerHTML = '<svg width="20" height="28" viewBox="0 0 11 15"><path d="M.5.5v12l3-2.700 1.900 4.500 1.900-.8-1.900-4.400h4z" fill="#000" stroke="#fff" stroke-width=".9"/></svg>'
    document.body.append(c)
    addEventListener('pointermove', (e) => Object.assign(c.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true)
  })
  const wait = (ms: number) => page.waitForTimeout(ms)
  const act = async (id: string, steps: Say[], pause = 450): Promise<void> => {
    for (const [name, inp, say, result] of steps) {
      app.tell(id, { do: 'tool', name, inp, say, ...(result ? { result } : {}) })
      await wait(pause)
    }
  }
  const begin = async (folder: string, message: string, title: string, on: 'desk' | 'bg' = 'desk'): Promise<string> => {
    const id = await app.claude(app.dir(folder), message, on)
    app.tell(id, { do: 'exec', py: nicer }, { do: 'raw', text: '\x1b[2J\x1b[3J\x1b[H' }, { do: 'print', text: `\x1b[38;5;110m>\x1b[0m ${message}\n` }, { do: 'title', text: title })
    return id
  }
  const move = async (sel: string, x = 0.5): Promise<{ x: number; y: number }> => {
    const b = (await page.locator(sel).first().boundingBox())!
    const to = { x: b.x + b.width * x, y: b.y + b.height / 2 }
    await page.mouse.move(to.x, to.y, { steps: 16 })
    await wait(250)
    return to
  }
  const click = async (sel: string, { x = 0.5, button = 'left' as 'left' | 'right' } = {}) => {
    const to = await move(sel, x)
    await page.mouse.click(to.x, to.y, { button })
  }
  const still = async (name: string, hide = true) => {
    await page.evaluate((h) => (document.getElementById('pointer')!.style.visibility = h ? 'hidden' : ''), hide)
    await page.screenshot({ path: `${out}/${name}.png` })
    await page.evaluate(() => (document.getElementById('pointer')!.style.visibility = ''))
  }

  const a = await begin('storefront', 'Fix the failing pricing tests.', 'Fix the pricing tests')
  const b = await begin('importer', 'Why is the import early in winter?', 'Nightly import in winter')
  const c = await begin('reader-survey', 'What do readers ask for most?', 'What readers ask for')
  const dev = await app.shell(app.dir('storefront'))
  await app.run(dev, './dev')
  const d = await begin('storefront', 'Draft the help page.', 'Help page draft', 'bg')
  await page.keyboard.press('Meta+1')
  await act(b, [['Read', { file_path: app.dir('importer/schedule.py') }, 'Read schedule.py'], ['Grep', { pattern: 'timezone' }, 'Searched for "timezone"']], 100)
  await act(c, [['Read', { file_path: app.dir('reader-survey/answers.csv') }, 'Read answers.csv']], 100)
  await act(d, [['Read', { file_path: app.dir('storefront/pages/pricing.md') }, 'Read pricing.md']], 100)
  await wait(900)

  let on = true
  let n = 0
  const t0 = Date.now()
  const film = (async () => {
    while (on) {
      const s = Date.now()
      await page.screenshot({ path: `${out}/f${String(n++).padStart(4, '0')}-${s - t0}.png`, scale: 'css' })
      await new Promise((r) => setTimeout(r, Math.max(0, 100 - (Date.now() - s))))
    }
  })()

  // Work goes on in four places at once.
  await act(a, [['Bash', { command: 'npm test' }, 'Ran npm test: 1 of 3 failed', '1 failed, 2 passed'], ['Read', { file_path: app.dir('storefront/src/pricing.js') }, 'Read src/pricing.js']], 600)
  await act(b, [['Edit', { file_path: app.dir('importer/schedule.py') }, 'Changed schedule.py']], 500)
  app.tell(c, { do: 'print', text: '\nHow should I count?\n\n  \x1b[1m1. Each reader once\x1b[0m\n  2. Every mention\n' }, { do: 'event', name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: {} }, { do: 'event', name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: {} })
  await app.is(c, 'ask')
  await act(a, [['Edit', { file_path: app.dir('storefront/src/pricing.js') }, 'Changed src/pricing.js']], 700)
  await act(b, [['Bash', { command: 'python3 -m unittest' }, 'Ran the tests: 6 passed', '6 passed']], 500)
  app.tell(b, { do: 'finish', text: 'Los Angeles was a fixed seven\nhours behind UTC. In winter it\nis eight, so 2 AM came early.\nIt uses the real time zone now.' })
  await app.is(b, 'back')
  await page.mouse.move(1000, 560)
  await wait(3300)
  await still('desk')

  // One finished, one needs an answer. The rest is out of the way.
  await click(`.pane[data-pane="${dev}"] [data-act=bg]`)
  await wait(900)
  app.tell(d, { do: 'finish', text: 'The help page is in help.md.' })
  await app.is(d, 'back')
  await wait(700)
  await click('#next')
  await wait(1200)
  app.tell(c, { do: 'print', text: '\x1b[38;5;110m>\x1b[0m Each reader once\n' }, { do: 'event', name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_input: {} })
  await wait(700)
  await act(c, [['Write', { file_path: app.dir('reader-survey/themes.md') }, 'Wrote themes.md']], 300)
  await click('#next')
  await wait(1700)
  await still('next')
  await app.is(b, 'read').catch(() => {})
  await act(a, [['Bash', { command: 'npm test' }, 'Ran npm test: all 3 passed', '3 passed']], 300)
  app.tell(a, { do: 'finish', text: 'Small teams were charged less\nthan nothing. It stops at zero\nnow, and all three tests pass.' })
  await app.is(a, 'back')
  await click(`.pane[data-pane="${a}"] [data-act=trace]`)
  await wait(1700)
  await still('trace')
  await click(`.pane[data-pane="${a}"] [data-act=trace]`)

  // Any folder opens as a terminal.
  await click('[data-rail=ex]')
  await wait(600)
  await click(`[data-dir="${app.dir('importer')}"]`, { x: 0.3, button: 'right' })
  await wait(400)
  await move('#menu [data-m=term]', 0.4)
  await wait(500)
  await still('folder', false)
  await page.mouse.down()
  await page.mouse.up()
  await wait(1300)

  // And a file opens beside them.
  await click(`[data-file="${app.dir('storefront/pages/pricing.md')}"]`, { x: 0.4 })
  await wait(700)
  await click('[data-fact=beside]')
  await wait(1700)
  await still('file')
  await click('[data-view=day]')
  await wait(300)
  await click('[data-day=prev]')
  await wait(400)
  await move('.tr .sg.back')
  await wait(1700)
  on = false
  await film
  await page.mouse.move(1430, 890)
  await click('[data-rail=ex]').catch(() => {})
  await wait(400)
  await page.mouse.move(1430, 890)
  await wait(200)
  await still('day')
  expect(n).toBeGreaterThan(100)
})
