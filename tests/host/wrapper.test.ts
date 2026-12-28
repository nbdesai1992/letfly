import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Rig, until } from './kit'
import type { FromHost } from '../../src/core/protocol'

/** The `claude` command inside our terminals, with a stand-in for the real one. */
let rig: Rig
let id: string
const events: Record<string, unknown>[] = []
beforeAll(async () => {
  rig = new Rig()
  const fake = join(rig.home, '.local/bin/claude')
  writeFileSync(fake, `#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done > "$HOME/args.txt"\nexit 7\n`)
  chmodSync(fake, 0o755)
  const old = rig.hosts.onMessage
  rig.hosts.onMessage = (m: FromHost) => {
    old(m)
    if (m.t === 'agent') events.push({ on: m.id, ...m.event })
  }
  id = await rig.open({ cwd: rig.home })
})
afterAll(() => rig.end())

const args = async (cmd: string): Promise<string[]> => {
  expect((await rig.run(id, cmd)).code).toBe(7)
  return readFileSync(join(rig.home, 'args.txt'), 'utf8').trim().split('\n').filter(Boolean)
}

describe('our claude command', () => {
  it('adds one settings file to a normal session, and nothing else', async () => {
    const a = await args('claude')
    expect(a[0]).toBe('[--settings]')
    expect(a[1]).toMatch(/resources\/claude\/settings\.json\]$/)
    expect(a).toHaveLength(2)
    expect((await args(`claude --model haiku "fix the; 'odd' name"`)).slice(2)).toEqual(['[--model]', '[haiku]', `[fix the; 'odd' name]`])
    expect((await args('claude explain')).slice(2)).toEqual(['[explain]'])
  })
  it('leaves other uses exactly alone', async () => {
    expect(await args('claude mcp list')).toEqual(['[mcp]', '[list]'])
    expect(await args('claude --version')).toEqual(['[--version]'])
    expect(await args('claude -p hello')).toEqual(['[-p]', '[hello]'])
    expect(await args('claude --settings mine.json')).toEqual(['[--settings]', '[mine.json]'])
  })
  it('delivers events from the right terminal, and drops ones with a wrong key', async () => {
    const tell = `"$LETFLY_CLAUDE/tell"`
    await rig.run(id, `echo '{"hook_event_name":"Stop","n":1}' | ${tell}`)
    await until('the event', () => events.length === 1)
    expect(events[0]).toEqual({ on: id, hook_event_name: 'Stop', n: 1 })
    await rig.run(id, `echo '{"n":2}' | LETFLY_KEY=guess ${tell}`)
    await rig.run(id, `echo '{"n":3}' | ${tell}`)
    await until('the next one', () => events.length === 2)
    expect(events[1]!.n).toBe(3)
  })
  it('never fails or holds Claude up when the app is gone', async () => {
    const t = Date.now()
    expect(await rig.run(id, `echo '{}' | LETFLY_EVENTS=/tmp/nothing-here "$LETFLY_CLAUDE/tell"`)).toMatchObject({ code: 0 })
    expect(Date.now() - t).toBeLessThan(2000)
  })
})
