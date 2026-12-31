import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { App, expect, test } from '../app/kit'

/**
 * The environments that are really on this Mac: a venv, two versions of Node and conda,
 * first in a plain shell and then under one real Claude Code conversation, which has to
 * survive every change. The scratch folder is inside one already trusted.
 */
/** Return, unless it would say yes to a permission. That is never a test's to give. */
async function enter(app: App): Promise<void> {
  const why = await app.page.evaluate(() => { const s = (window as any).lf.get(); const id = s.desk.peek ?? s.desk.focus; const a = s.terms[id]?.agent; return a?.st === 'ask' ? a.why : null })
  if (why !== null && why !== 'Asked you a question') throw new Error(`Claude is asking for permission here (${why}), so Return was not pressed.`)
  await app.page.keyboard.press('Enter')
}

const SCRATCH = process.env.LETFLY_SCRATCH!
const real = homedir()
const seen: string[] = []
const say = (what: string, got: string) => (seen.push(`${what.padEnd(40)} ${got}`), writeFileSync('/tmp/lf-envs.txt', seen.join('\n') + '\n'))

function setup(app: App, name: string): string {
  const dir = join(SCRATCH, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  execFileSync('/usr/bin/python3', ['-m', 'venv', '--without-pip', join(dir, '.venv')])
  writeFileSync(join(dir, '.nvmrc'), '20\n')
  // The tests keep a home of their own. The environments in it are the real ones.
  for (const p of ['.nvm', 'opt/anaconda3', '.conda/environments.txt', '.rbenv']) {
    if (!existsSync(join(real, p))) continue
    mkdirSync(join(app.home, p, '..'), { recursive: true })
    symlinkSync(join(real, p), join(app.home, p))
  }
  // Claude finds its sign-in in the real home, and may run only these two harmless things.
  const bin = join(app.home, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nHOME=${real} exec ${real}/.local/bin/claude --model haiku --permission-mode default --allowedTools "Bash(which python3)" "Bash(node --version)" "$@"\n`)
  chmodSync(join(bin, 'claude'), 0o755)
  app.save({ roots: [dir], open: [dir] })
  writeFileSync(join(app.home, '.zshrc'), `PS1='%1~ > '\nexport PATH="${bin}:$PATH"\n`)
  return dir
}
const only = (app: App): Promise<string> => app.page.evaluate(() => Object.keys((window as any).lf.get().terms)[0]!)
const chip = (app: App) => app.page.locator('.pane.focus .chip')
async function labels(app: App): Promise<string[]> {
  await chip(app).click()
  const all = await app.page.locator('[data-pe]').evaluateAll((x) => x.map((e) => (e as HTMLElement).dataset.pe!))
  await app.page.keyboard.press('Escape')
  return all
}
async function change(app: App, label: string): Promise<string> {
  const was = await only(app)
  await chip(app).click()
  await app.page.locator(`[data-pe="${label}"]`).click()
  await expect.poll(async () => { const now = await only(app); return !!now && now !== was }, { timeout: 30_000 }).toBe(true)
  return only(app)
}
const pick = (all: string[]) => ({ venv: all.find((l) => l.includes('.venv'))!, node22: all.find((l) => l.startsWith('Node 22'))!, conda: all.find((l) => /conda|bert/i.test(l))! })
const WANT = { venv: ['.venv/bin/python3'], node22: ['v22.'], conda: ['anaconda3'] } as const

test('a shell in each real environment', async ({ app }) => {
  test.setTimeout(120_000)
  const dir = setup(app, 'real-envs-shell')
  await app.open({ width: 1440, height: 900 })
  await app.shell(dir)
  await expect(chip(app)).toHaveText('Node 20')
  const all = await labels(app)
  say('Offered', all.join(', '))
  const to = pick(all)
  for (const k of ['venv', 'node22', 'conda'] as const) {
    const id = await change(app, to[k])
    await app.page.waitForFunction((i) => (window as any).lf.get().terms[i]?.ready, id)
    await app.run(id, 'echo "[$(which python3)] [$(node --version)]"')
    // Only what came after this start, since the old text is still above it.
    const after = async () => (await app.text(id)).split('Started again in').at(-1)!.match(/\n(\[[^\]$]*\] \[[^\]$]*\])/)?.[1] ?? ''
    await expect.poll(after).not.toBe('')
    const got = await after()
    say(`Shell in ${to[k]}`, got.replaceAll(app.home, '~').replaceAll(SCRATCH, '…'))
    for (const w of WANT[k]) expect(got).toContain(w)
  }
})

test('one Claude conversation through each real environment', async ({ app }) => {
  test.setTimeout(600_000)
  const dir = setup(app, 'real-envs-claude')
  await app.open({ width: 1440, height: 900 })
  const first = await app.shell(dir)
  const agent = (id: string) => app.page.evaluate((i) => (window as any).lf.get().terms[i]?.agent, id)
  const until = (id: string, states: string[]) => app.page.waitForFunction(([i, s]) => (s as string[]).includes((window as any).lf.get().terms[i as string]?.agent?.st), [id, states] as const, { timeout: 90_000 }).catch(async () => { throw new Error(`wanted ${states}, got ${JSON.stringify(await agent(id))}\n${(await app.text(id)).slice(-1800)}`) })
  const ask = async (id: string, text: string) => {
    await app.type(id, text)
    await app.page.waitForTimeout(400)
    await enter(app)
    await until(id, ['work'])
    await until(id, ['back', 'read'])
    await app.page.waitForTimeout(500)
  }
  const word = `kestrel-${randomUUID().slice(0, 4)}`
  await app.run(first, 'claude')
  await until(first, ['ready'])
  await app.page.waitForTimeout(1500)
  await ask(first, `The code word is ${word}. Reply with just the word ok.`)
  const session = (await agent(first)).session
  say('Claude started in Node 20', session)
  const to = pick(await labels(app))
  for (const k of ['venv', 'node22', 'conda'] as const) {
    const id = await change(app, to[k])
    await until(id, ['ready', 'read', 'back'])
    await app.page.waitForTimeout(2000)
    await ask(id, 'Run exactly `which python3` and then exactly `node --version`, as two separate commands. Then reply on one line with the code word, a space, the python path, a space, and the node version.')
    const text = (await app.text(id)).replace(/\s+/g, ' ')
    expect((await agent(id)).session).toBe(session)
    const line = text.slice(text.lastIndexOf(word), text.lastIndexOf(word) + 260)
    say(`Claude in ${to[k]}`, line.replaceAll(app.home, '~').replaceAll(SCRATCH, '…').slice(0, 170))
    expect(line).toContain(word)
    for (const w of WANT[k]) expect(line.replaceAll(' ', '')).toContain(w)
  }
})
