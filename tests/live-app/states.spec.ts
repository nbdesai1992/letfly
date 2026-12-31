import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { App, expect, test } from '../app/kit'

/**
 * Every row of the state table, with real Claude Code in the real app. Uses the person's
 * own plan, so never part of the normal run. It never grants a permission: the scratch
 * folder is inside one already trusted, and every permission question is answered with Esc.
 */
/** Return, unless it would say yes to a permission. That is never a test's to give. */
async function enter(app: App): Promise<void> {
  const why = await app.page.evaluate(() => { const s = (window as any).lf.get(); const id = s.desk.peek ?? s.desk.focus; const a = s.terms[id]?.agent; return a?.st === 'ask' ? a.why : null })
  if (why !== null && why !== 'Asked you a question') throw new Error(`Claude is asking for permission here (${why}), so Return was not pressed.`)
  await app.page.keyboard.press('Enter')
}

const SCRATCH = process.env.LETFLY_SCRATCH!
const out = '/tmp/lf-states.txt'
const row = (id: string) => `.row[data-id="${id}"]`
const seen: string[] = []
const say = (what: string, got: string) => (seen.push(`${what.padEnd(46)} ${got}`), writeFileSync(out, seen.join('\n') + '\n'))

async function setup(app: App, name: string, settings: object): Promise<{ id: string; dir: string }> {
  const dir = join(SCRATCH, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, '.claude'), { recursive: true })
  writeFileSync(join(dir, '.claude/settings.local.json'), JSON.stringify(settings))
  appendFileSync(join(app.home, '.zshrc'), `export PATH="${homedir()}/.local/bin:$PATH"\n`)
  await app.open({ width: 1440, height: 900 })
  return { id: await app.shell(dir), dir }
}
/** Only Claude gets the real home, to find its sign-in. The shell keeps its throwaway one. */
const claude = (args = '', env = ''): string => `${env} HOME=${homedir()} claude --model haiku ${args}`
const agent = (app: App, id: string) => app.page.evaluate((i) => (window as any).lf.get().terms[i]?.agent, id)
const until = async (app: App, id: string, st: string, ms = 90_000) => {
  await app.page.waitForFunction(([i, s]) => (window as any).lf.get().terms[i!]?.agent?.st === s, [id, st], { timeout: ms }).catch(async () => {
    throw new Error(`wanted ${st}, got ${JSON.stringify(await agent(app, id))}\n${(await app.text(id)).slice(-1500)}`)
  })
  return agent(app, id)
}
async function ask(app: App, id: string, text: string): Promise<void> {
  await app.type(id, text)
  await app.page.waitForTimeout(400)
  await enter(app)
}
const settle = (app: App) => app.page.waitForTimeout(1500)

test('one session through every state', async ({ app }) => {
  test.setTimeout(600_000)
  const { id, dir } = await setup(app, 'live-a', { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo ran >> own-hook.txt' }] }] } })
  await app.run(id, 'sleep 2')
  await expect(app.page.locator(row(id))).toHaveAttribute('data-st', 'work')
  say('No Claude, a program running', 'gray wheel, and not counted: ' + (await app.page.locator('#next').textContent()))
  await expect(app.page.locator(row(id))).toHaveAttribute('data-st', 'idle')

  await app.run(id, claude('--permission-mode default --allowedTools "Bash(sleep *)"'))
  const a = await until(app, id, 'ready', 60_000)
  say('SessionStart', `${a.st}`)
  await settle(app)
  await ask(app, id, 'Reply with just the word ok.')
  const b = await until(app, id, 'work')
  say('UserPromptSubmit, typed', `${b.st}, asked: ${b.asked}`)
  const c = await until(app, id, 'back')
  await app.page.waitForTimeout(1800)
  say('Stop, nothing left', `${c.st}, note: ${JSON.stringify((await agent(app, id)).note)}`)
  expect(existsSync(join(dir, 'own-hook.txt'))).toBe(true)
  say('The folder’s own Stop hook', `ran ${readFileSync(join(dir, 'own-hook.txt'), 'utf8').trim().split('\n').length} time`)
  await app.front(true)
  await until(app, id, 'read', 5000)
  say('Looked at for 1.5 s', 'read')
  await app.front(false)

  await ask(app, id, 'Use the AskUserQuestion tool to ask me one question with two options, tea or coffee. Then say which one I picked.')
  const q = await until(app, id, 'ask')
  say('A question', `${q.st}, ${q.why}`)
  await settle(app)
  await enter(app)
  await until(app, id, 'work', 20_000)
  say('Its answer', 'work')
  await until(app, id, 'back')

  await ask(app, id, 'Run exactly this shell command and nothing else: touch made-by-test')
  const p = await until(app, id, 'ask')
  say('PermissionRequest', `${p.st}, ${p.why}`)
  await settle(app)
  await app.page.keyboard.press('Escape')
  await until(app, id, 'read', 20_000)
  say('Interrupt, by you at the permission', 'read')
  expect(existsSync(join(dir, 'made-by-test'))).toBe(false)

  await ask(app, id, 'Write a 600 word story about a lighthouse. No tools.')
  await until(app, id, 'work')
  await app.page.waitForTimeout(3000)
  await app.page.keyboard.press('Escape')
  await until(app, id, 'read', 20_000)
  say('Interrupt, by you while working', 'read')

  await ask(app, id, 'Use Bash with run_in_background set to true to run: sleep 12. Then reply with just: started. When it ends, reply with just: over.')
  await app.page.waitForFunction((i) => (window as any).lf.get().terms[i]?.agent?.left > 0, id, { timeout: 90_000 })
  const w = await agent(app, id)
  say('Stop, with work left', `${w.st}, ${w.why}`)
  await until(app, id, 'back')
  const o = await agent(app, id)
  say('Claude carrying on by itself', `${o.st}, and your last request is still: ${String(o.asked).slice(0, 30)}…`)

  const before = await agent(app, id)
  await ask(app, id, '/compact')
  await expect.poll(() => app.text(id), { timeout: 90_000 }).toMatch(/[Cc]ompacted/)
  await settle(app)
  const after = await agent(app, id)
  say('SessionStart after compacting', `${before.st} then ${after.st}, same request: ${before.asked === after.asked}`)
  expect(after.asked).toBe(before.asked)

  await ask(app, id, '/clear')
  await app.page.waitForFunction(([i, s]) => { const x = (window as any).lf.get().terms[i!]?.agent; return x && x.session !== s && x.st === 'ready' }, [id, before.session], { timeout: 30_000 })
  say('SessionEnd and SessionStart from /clear', 'ready, new session')
  await ask(app, id, '/exit')
  await app.page.waitForFunction((i) => !(window as any).lf.get().terms[i].agent && !(window as any).lf.get().terms[i].running, id, { timeout: 30_000 })
  say('SessionEnd', 'plain shell')

  await app.run(id, claude(`--resume ${before.session}`))
  const r = await until(app, id, 'ready', 60_000)
  say('Resumed', `${r.st}, same session: ${r.session === before.session}, title: ${r.title}`)
  const shell = await app.state((s) => Object.values(s.terms)[0]!.pid)
  const kid = execFileSync('/usr/bin/pgrep', ['-P', String(shell)], { encoding: 'utf8' }).trim().split('\n').map(Number)
  for (const k of kid) process.kill(k, 'SIGKILL')
  await app.page.waitForFunction((i) => !(window as any).lf.get().terms[i].agent, id, { timeout: 15_000 })
  say('The process is gone', 'plain shell')
})

test('an error only you can fix', async ({ app }) => {
  test.setTimeout(150_000)
  const { id } = await setup(app, 'live-b', {})
  await app.run(id, `HOME=${homedir()} claude --model claude-does-not-exist-1`)
  await until(app, id, 'ready', 60_000)
  await settle(app)
  await ask(app, id, 'Hello')
  const e = await until(app, id, 'ask')
  say('StopFailure', `${e.st}, ${e.why}`)
})

test('full screen: unread clears after 3 seconds, not 1.5', async ({ app }) => {
  test.setTimeout(150_000)
  const { id } = await setup(app, 'live-c', {})
  await app.run(id, claude('', 'CLAUDE_CODE_NO_FLICKER=1'))
  await until(app, id, 'ready', 60_000)
  await settle(app)
  expect(await app.page.evaluate((i) => (window as any).lf.views.get(i).full(), id)).toBe(true)
  await ask(app, id, 'Reply with just the word ok.')
  await until(app, id, 'back')
  const t0 = Date.now()
  await app.front(true)
  await until(app, id, 'read', 6000)
  const ms = Date.now() - t0
  say('Full screen, looked at', `read after ${(ms / 1000).toFixed(1)} s`)
  expect(ms).toBeGreaterThan(2800)
})

test('hooks turned off: status is a guess, and says so', async ({ app }) => {
  test.setTimeout(150_000)
  const { id } = await setup(app, 'live-d', { disableAllHooks: true })
  await app.run(id, claude())
  await app.page.waitForFunction((i) => (window as any).lf.get().terms[i]?.agent?.approx, id, { timeout: 60_000 })
  await settle(app)
  await ask(app, id, 'Write a 150 word story about a lighthouse. No tools.')
  await until(app, id, 'work', 30_000)
  await until(app, id, 'back')
  say('Hooks blocked', `working then finished, marked as a guess: ${(await agent(app, id)).approx}`)
})
