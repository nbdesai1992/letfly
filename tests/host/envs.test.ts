import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dateOf, readEntries } from '../../src/core/day'
import { Rig, sleep, until } from './kit'

let rig: Rig
beforeEach(() => void (rig = new Rig()))
afterEach(() => rig.end())
const read = (name: string): string => readFileSync(join(rig.home, name), 'utf8').trim()

describe.each(['/bin/zsh', '/bin/bash', '/usr/local/bin/fish'].filter((s) => existsSync(s)))('an environment in %s', (shell) => {
  it('goes first once your startup files are done, and is yours to change after that', async () => {
    const bin = join(rig.home, "it's; an env/bin")
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'python3'), '#!/bin/sh\necho the picked one\n')
    chmodSync(join(bin, 'python3'), 0o755)
    // Made up now, so it cannot be in anyone's command line already.
    const secret = `a b;$(touch gotcha) ${randomUUID()}`
    const id = await rig.open({ shell, cwd: rig.home, env: { id: 'venv:x', label: 'Python 3.12 (x)', bin, set: { VIRTUAL_ENV: join(rig.home, "it's; an env") } }, settingsFile: '.env.staging', vars: { API_TOKEN: secret, PATH: '/nowhere', LETFLY_KEY: 'no' } })
    expect(rig.info(id)).toMatchObject({ env: { id: 'venv:x', label: 'Python 3.12 (x)' }, settingsFile: '.env.staging' })
    await rig.run(id, `python3 > "$HOME/which.txt"; printf %s "$VIRTUAL_ENV" > "$HOME/venv.txt"; printf %s "$API_TOKEN" > "$HOME/token.txt"; command -v claude > "$HOME/claude.txt"; env | sort > "$HOME/env.txt"`)
    expect(read('which.txt')).toBe('the picked one')
    expect(read('venv.txt')).toBe(join(rig.home, "it's; an env"))
    expect(read('token.txt')).toBe(secret)
    expect(read('claude.txt')).toContain('/resources/bin/claude')
    expect(read('env.txt')).not.toMatch(/LETFLY_ENV(_SET)?=/)
    expect(existsSync(join(rig.home, 'gotcha'))).toBe(false)
    // The value is not in any command line that other programs could list.
    expect(execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8' })).not.toContain(secret)
    await rig.run(id, shell.endsWith('fish') ? 'set -gx PATH /usr/bin /bin' : 'export PATH=/usr/bin:/bin')
    await rig.run(id, `command -v python3 > "$HOME/later.txt"`)
    expect(read('later.txt')).toBe('/usr/bin/python3')
  })

  it('changes the tools Claude Code uses, not which Claude Code you get', async () => {
    const put = (dir: string, name: string, text: string): string => {
      mkdirSync(join(rig.home, dir), { recursive: true })
      writeFileSync(join(rig.home, dir, name), text)
      chmodSync(join(rig.home, dir, name), 0o755)
      return join(rig.home, dir)
    }
    const says = (what: string): string => `#!/bin/sh\necho "${what} $(basename "$1")" > "$HOME/ran.txt"\n`
    // An old copy that came with Node 20, and an even older Node that could not run Claude Code at all.
    const old = put('node 20/bin', 'claude', '#!/usr/bin/env node\n')
    put('node 20/bin', 'node', says('node 20'))
    const env = { id: 'node:v20.1.0', label: 'Node 20', bin: old, set: {} }
    const run = async (id: string): Promise<string> => (await rig.run(id, 'claude --version'), read('ran.txt'))
    // It is the only one, so it is used.
    rmSync(join(rig.home, '.local/bin/claude'))
    expect(await run(await rig.open({ shell, cwd: rig.home, env }))).toBe('node 20 claude')
    // Your usual one, installed on its own.
    const usual = put('.local/bin', 'claude', `#!/bin/sh\necho "usual, with $(command -v node)" > "$HOME/ran.txt"\n`)
    const id = await rig.open({ shell, cwd: rig.home, env })
    expect(await run(id)).toBe(`usual, with ${old}/node`)
    // Your usual one, installed with another Node. It keeps that Node.
    put('.local/bin', 'claude', '#!/usr/bin/env node\n')
    put('.local/bin', 'node', says('its own node'))
    expect(await run(id)).toBe('its own node claude')
    expect(usual).toBeTruthy()
  })
})

describe('starting a terminal again', () => {
  it('keeps its text, and picks up the same Claude conversation', async () => {
    rig.standIn()
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    const { session } = await rig.state(id, 'work')
    rig.tell(id, { do: 'finish', text: 'words to keep' })
    await rig.state(id, 'back')
    await sleep(200)
    const old = await rig.hosts.of(id)!.words(id)
    expect(old).toContain('words to keep')
    const again = await rig.open({ cwd: rig.home, restore: old, carryOn: { session: session ?? null, args: [] } })
    expect((await rig.state(again, 'ready')).session).toBe(session)
    await rig.watch(again)
    await until('its old text', () => rig.text(again).includes('words to keep'))
  })
  it('gives Claude the options it had, in the folder it was started in', async () => {
    rig.standIn()
    const proj = join(rig.home, "it's a proj")
    mkdirSync(proj)
    const id = await rig.open({ cwd: rig.home })
    rig.type(id, `cd "it's a proj" && claude --model opus Go\r`)
    const a = await rig.state(id, 'work')
    expect(a.cwd).toMatch(/it's a proj$/)
    expect(rig.info(id)!.cwd).toBe(rig.home)
    const again = await rig.open({ cwd: a.cwd!, carryOn: { session: a.session!, args: ['--model', 'opus', '--add-dir', "a b'c", '=x'] } })
    await rig.state(again, 'ready')
    expect(rig.info(again)!.running).toBe(`claude --resume ${a.session} --model opus --add-dir 'a b'\\''c' '=x'`)
  })
})

describe('the record', () => {
  const file = (): string => join(rig.dir, 'record', `${dateOf(Date.now())}.jsonl`)
  it('has a line for each thing that happens, and nothing anyone typed, read or named', async () => {
    rig.standIn()
    const root = join(rig.home, 'work; one')
    rig.hosts.onJoin = (h) => h.send({ t: 'about', roots: [root], record: true })
    const ids = [await rig.open({ cwd: join(root, 'ünï code'), claude: 'Fix zebra-quartz' })]
    const id = ids[0]!
    await rig.state(id, 'work')
    rig.tell(id, { do: 'tool', name: 'Write', inp: { file_path: join(root, 'secret-plan.md') } }, { do: 'event', name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'zebra' } })
    await rig.state(id, 'ask')
    rig.tell(id, { do: 'event', name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'zebra' } })
    await rig.state(id, 'work')
    rig.tell(id, { do: 'finish', text: 'zebra answer' })
    await rig.state(id, 'back')
    const host = rig.hosts.of(id)!
    host.send({ t: 'note', id, event: 'sent_to_background' })
    host.send({ t: 'mark', id, as: 'seen' })
    await rig.state(id, 'read')
    host.send({ t: 'locked', on: true })
    host.send({ t: 'locked', on: true })
    host.send({ t: 'locked', on: false })
    const next = await rig.open({ cwd: root, from: id })
    rig.type(id, 'more zebra\r')
    await rig.state(id, 'work')
    host.send({ t: 'close', id })
    await until('it to close', () => rig.exits.has(id))
    const text = readFileSync(file(), 'utf8')
    const all = readEntries(text)
    expect(all.filter((e) => e.terminal !== next).map((e) => e.event)).toEqual(['started', 'asked', 'needs_you', 'answered', 'finished', 'sent_to_background', 'read', 'away', 'here', 'asked', 'closed'])
    expect(all.find((e) => e.terminal === next)).toMatchObject({ event: 'started', folder: 'work; one', from: id })
    expect(all.at(-1)!.folder).toBe('work; one')
    for (const word of ['zebra', 'secret-plan', 'Fix', rig.home]) expect(text).not.toContain(word)
    // Turned off, it writes nothing at all.
    rig.hosts.of(next)!.send({ t: 'about', roots: [], record: false })
    const before = readFileSync(file(), 'utf8')
    await rig.open()
    await sleep(100)
    expect(readFileSync(file(), 'utf8')).toBe(before)
    expect(readdirSync(join(rig.dir, 'record')).filter((f) => f.endsWith('.jsonl'))).toHaveLength(1)
  })
  it('leaves nothing open when it is turned off, or when everything ends without a word', async () => {
    rig.standIn()
    const about = (record: boolean) => ({ t: 'about' as const, roots: [rig.home], record })
    rig.hosts.onJoin = (h) => h.send(about(true))
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    await rig.state(id, 'work')
    const host = rig.hosts.of(id)!
    host.send(about(false))
    host.send(about(true))
    host.send({ t: 'locked', on: true })
    const events = (): string[] => (existsSync(file()) ? readEntries(readFileSync(file(), 'utf8')).map((e) => e.event) : [])
    await until('the lock', () => events().includes('away'))
    expect(events()).toEqual(['started', 'asked', 'done', 'asked', 'away'])
    // The Mac is switched off for ten minutes, locked and in the middle of work.
    process.kill(host.record.pid, 'SIGKILL')
    await until('it to be gone', () => rig.hosts.terms.length === 0)
    const here = join(rig.dir, 'record/.here')
    writeFileSync(here, String(Date.now() - 600_000))
    await rig.open({ id, cwd: rig.home })
    rig.hosts.of(id)!.send({ t: 'locked', on: false })
    await until('the end of the lock', () => events().includes('here'))
    expect(events().slice().sort()).toEqual(['asked', 'asked', 'asleep', 'away', 'awake', 'done', 'here', 'started', 'started'].sort())
    const all = readEntries(readFileSync(file(), 'utf8'))
    expect(Date.now() - all.find((e) => e.event === 'asleep')!.at).toBeGreaterThan(590_000)
    expect(Number(readFileSync(here, 'utf8'))).toBeGreaterThan(Date.now() - 20_000)
  })
})

describe('files an agent changes', () => {
  it('are reported until someone opens them, also to an app that connects later', async () => {
    rig.standIn()
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    await rig.state(id, 'work')
    const [made, changed] = [join(rig.home, 'new.md'), join(rig.home, 'old.md')]
    rig.tell(id, { do: 'event', name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: made }, tool_response: { type: 'create' } }, { do: 'event', name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: made } }, { do: 'event', name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: changed } })
    await until('both', () => rig.touched.get(changed) !== undefined)
    expect(rig.touched.get(made)).toBe(true)
    rig.hosts.of(id)!.send({ t: 'looked', path: changed })
    await sleep(100)
    rig.hosts.disconnect()
    const later = new Rig({ dir: rig.dir, home: rig.home })
    await later.hosts.adopt()
    await until('what was missed', () => later.touched.size > 0)
    expect([...later.touched]).toEqual([[made, true]])
    rig = later
  })
})
