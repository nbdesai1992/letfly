import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Rig, sleep, until } from './kit'

/** The host following a Claude session, with a stand-in that sends the same events and writes the same file. */
let rig: Rig
beforeEach(() => {
  rig = new Rig()
  rig.standIn()
})
afterEach(() => rig.end())
const bash = { tool_name: 'Bash', tool_input: { command: 'rm x' } }

describe('a session', () => {
  it('goes from asked to finished, with a note made from what happened', async () => {
    const id = await rig.open({ cwd: rig.home, claude: 'Fix the clock' })
    const a = await rig.state(id, 'work')
    expect(a).toMatchObject({ asked: 'Fix the clock', title: 'Fix the clock' })
    await until('a note', () => rig.info(id).agent?.note?.next[0] === 'Fix the clock')
    rig.tell(id, { do: 'title', text: 'Fix the importer clock' }, { do: 'tool', name: 'Edit', inp: { file_path: join(rig.home, 'clock.py') } }, { do: 'tool', name: 'Bash', inp: { command: 'pytest' }, result: '3 passed' })
    await until('the note to follow along', () => rig.info(id).agent?.note?.done.join() === 'Changed clock.py,Tests: all 3 passed')
    expect(rig.info(id).agent!.title).toBe('Fix the importer clock')
    rig.tell(id, { do: 'finish', text: 'It adds the minutes now.\n\nDo you want me to commit it?' })
    const b = await rig.state(id, 'back')
    expect(b.note).toEqual({ done: ['Changed clock.py', 'Tests: all 3 passed'], next: ['Do you want me to commit it?'] })
    expect(rig.news).toEqual([`${id} back`])
    // Asking again, by typing.
    rig.type(id, 'yes please\r')
    expect(await rig.state(id, 'work')).toMatchObject({ asked: 'yes please', title: 'Fix the importer clock' })
    rig.type(id, '\x1b')
    await rig.state(id, 'read')
    rig.tell(id, { do: 'exit' })
    await until('a plain shell', () => rig.info(id).agent === null && rig.info(id).running === null)
  })

  it('needs you for a permission, until you answer or its tool runs', async () => {
    const id = await rig.open({ cwd: rig.home, claude: 'Clean up' })
    await rig.state(id, 'work')
    rig.tell(id, { do: 'event', name: 'PermissionRequest', ...bash })
    await sleep(700)
    expect((await rig.state(id, 'ask')).why).toBe('Wants to run a command')
    rig.type(id, '1')
    await rig.state(id, 'work')
    rig.tell(id, { do: 'event', name: 'PermissionRequest', ...bash }, { do: 'event', name: 'PostToolUse', ...bash })
    await until('the second question to come and go', () => rig.news.length === 2 && rig.info(id).agent!.st === 'work')
    expect(rig.news).toEqual([`${id} ask`, `${id} ask`])
  })

  it('is right even while nobody is connected, and can be read and marked', async () => {
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    await rig.state(id, 'work')
    rig.hosts.disconnect()
    rig.tell(id, { do: 'finish' })
    await sleep(800)
    const later = new Rig({ dir: rig.dir, home: rig.home })
    await later.hosts.adopt()
    expect(later.info(id).agent!.st).toBe('back')
    const mark = (as: 'seen' | 'unread' | 'done') => later.hosts.of(id)!.send({ t: 'mark', id, as })
    mark('seen')
    await later.state(id, 'read')
    mark('unread')
    await later.state(id, 'back')
    mark('done')
    await later.state(id, 'done')
    rig = later
  })

  it('that dies without a word leaves a plain shell', async () => {
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    await rig.state(id, 'work')
    rig.tell(id, { do: 'exec', py: 'os.kill(os.getpid(), 9)' })
    await until('a plain shell', () => rig.info(id).agent === null, 6000)
    // It was cut off, which is worth a look.
    expect(rig.info(id).rang).not.toBeNull()
    expect(rig.news).toEqual([`${id} back`])
  })
})

describe('after the Mac restarts', () => {
  it('a session can be picked up again, only when asked', async () => {
    const id = await rig.open({ cwd: rig.home, claude: 'Go' })
    const { session } = await rig.state(id, 'work')
    const memo = join(rig.dir, 'screens', `${id}.json`)
    await until('it to be saved', () => existsSync(memo) && readFileSync(memo, 'utf8').includes(session), 20_000)
    const saved = JSON.parse(readFileSync(memo, 'utf8')) as { cwd: string; agent: { session: string; title: string } }
    expect(saved).toEqual({ cwd: rig.home, agent: { session, title: 'Go', cwd: rig.home } })
    const again = await rig.open({ cwd: saved.cwd, resume: saved.agent })
    await sleep(400)
    expect(rig.info(again)).toMatchObject({ running: null, agent: null, resume: saved.agent })
    // Half a command is waiting at the prompt.
    rig.type(again, 'touch gotcha ')
    await sleep(200)
    rig.hosts.of(again)!.send({ t: 'resume', id: again })
    expect((await rig.state(again, 'ready')).session).toBe(session)
    expect(rig.info(again).resume).toBeNull()
    expect(existsSync(join(rig.home, 'gotcha'))).toBe(false)
    // Still worth going back to after another restart, though nothing was asked this time.
    const file = join(rig.dir, 'screens', `${again}.json`)
    await until('it to be saved', () => existsSync(file) && readFileSync(file, 'utf8').includes(session), 20_000)
  }, 60_000)
  it('never types something that is not a session', async () => {
    const id = await rig.open({ cwd: rig.home, resume: { session: 'x; touch gotcha', title: null } })
    rig.hosts.of(id)!.send({ t: 'resume', id })
    await rig.run(id, 'true')
    expect(existsSync(join(rig.home, 'gotcha'))).toBe(false)
  })
})

describe('without events', () => {
  it('the window title is used instead, and says it is a guess', async () => {
    const id = await rig.open({ cwd: rig.home })
    rig.type(id, 'NO_HOOKS=1 claude "Do it"\r')
    const a = await rig.state(id, 'work', 14_000)
    expect(a.approx).toBe(true)
    rig.tell(id, { do: 'finish' })
    await rig.state(id, 'back')
  }, 25_000)
  it('a bell from any program counts as finished', async () => {
    const id = await rig.open()
    await rig.run(id, `printf '\\007'`)
    await until('it', () => rig.info(id).rang !== null)
    expect(rig.news).toEqual([`${id} back`])
    rig.hosts.of(id)!.send({ t: 'mark', id, as: 'seen' })
    await until('it to clear', () => rig.info(id).rang === null)
  })
})

describe('ten sessions at once', () => {
  it('are never wrong for more than two seconds', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => rig.open({ cwd: rig.home, claude: `Job ${i}` })))
    await Promise.all(ids.map((id) => rig.state(id, 'work', 15_000)))
    let worst = 0
    // Each goes its own way, over and over.
    await Promise.all(
      ids.map(async (id, i) => {
        for (let n = 0; n < 8; n++) {
          const pick = (i + n) % 4
          const t0 = Date.now()
          if (pick === 0) rig.tell(id, { do: 'finish' })
          else if (pick === 1) rig.tell(id, { do: 'event', name: 'PermissionRequest', ...bash })
          else if (pick === 2) rig.type(id, '\x1b')
          else rig.tell(id, { do: 'finish', left: [{ type: 'subagent' }] })
          if (pick === 3) await until('waiting', () => rig.info(id).agent?.left === 1)
          else await rig.state(id, ['back', 'ask', 'read'][pick]!)
          worst = Math.max(worst, Date.now() - t0)
          const t1 = Date.now()
          rig.type(id, `again ${n}\r`)
          await until('work', () => rig.info(id).agent?.asked === `again ${n}` && rig.info(id).agent?.st === 'work')
          worst = Math.max(worst, Date.now() - t1)
        }
      })
    )
    expect(worst).toBeLessThan(2000)
  }, 60_000)
})
