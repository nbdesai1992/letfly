import { spawn } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Rig, sleep, until } from './kit'

describe('a host that freezes', () => {
  it('is noticed, does not stop new terminals, and comes back with nothing lost', async () => {
    const rig = new Rig()
    const id = await rig.open()
    await rig.watch(id)
    rig.type(id, `i=0; while :; do i=$((i+1)); echo "n$i"; sleep 0.05; done\r`)
    await until('counting', () => rig.text(id).includes('\nn10'))
    const { pid, shell } = { pid: rig.hosts.of(id)!.record.pid, shell: rig.info(id).pid }
    process.kill(pid, 'SIGSTOP')
    const t0 = Date.now()
    try {
      // Before anyone has noticed, a new terminal waits five seconds and then goes elsewhere.
      const other = await rig.open()
      expect(Date.now() - t0).toBeLessThan(9000)
      expect(rig.hosts.of(other)!.record.pid).not.toBe(pid)
      expect((await rig.run(other, 'echo fine')).code).toBe(0)
      await until('the silence to be noticed', () => rig.silent.has(id), 16_000)
      expect(Date.now() - t0).toBeLessThan(16_000)
      expect(rig.silent.has(other)).toBe(false)
    } finally {
      process.kill(pid, 'SIGCONT')
    }
    await until('it to be heard again', () => !rig.silent.has(id))
    expect(rig.info(id).pid).toBe(shell)
    const nums = () => [...rig.text(id).matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
    const at = nums().at(-1)!
    await until('more numbers', () => nums().at(-1)! > at + 10)
    expect(nums()).toEqual(nums().map((_, i) => i + 1))
    // The terminal it was asked for while frozen must not turn up twice.
    await sleep(500)
    expect(rig.hosts.terms.map((t) => t.id).sort()).toEqual([...new Set(rig.hosts.terms.map((t) => t.id))].sort())
    expect(rig.hosts.terms).toHaveLength(2)
    await rig.end()
  }, 60_000)
})

describe('a record left by a host that is gone', () => {
  it('is not believed because some other program now has its number', async () => {
    const rig = new Rig()
    const stranger = spawn('/bin/sleep', ['30'])
    const file = join(rig.dir, 'run', 'old-123456.json')
    writeFileSync(file, JSON.stringify({ hostId: 'old-123456', pid: stranger.pid, socketPath: join(rig.dir, 'run', 'old.sock'), token: 'x', version: 'test', protocol: 1, identity: 'another-boot', startedAt: 1, ids: ['a'] }))
    const t0 = Date.now()
    await rig.hosts.adopt()
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(rig.hosts.unsure).toBe(false)
    expect(rig.hosts.waiting()).toEqual([])
    expect(existsSync(file)).toBe(false)
    expect(stranger.exitCode).toBeNull()
    stranger.kill()
    await rig.end()
  })
})

describe('last words', () => {
  it('always arrive before a terminal says goodbye', async () => {
    const rig = new Rig()
    const words = new Map<string, string>()
    const atExit = new Map<string, string>()
    const onData = rig.hosts.onData
    rig.hosts.onData = (id, b) => {
      words.set(id, (words.get(id) ?? '') + Buffer.from(b).toString('latin1'))
      onData(id, b)
    }
    const onMessage = rig.hosts.onMessage
    rig.hosts.onMessage = (m) => {
      if (m.t === 'exit') atExit.set(m.id, words.get(m.id) ?? '')
      onMessage(m)
    }
    for (let round = 0; round < 5; round++) {
      const ids = await Promise.all(Array.from({ length: 10 }, () => rig.open()))
      await Promise.all(ids.map((id) => rig.watch(id)))
      for (const id of ids) rig.type(id, `exec sh -c 'seq 1 4000; echo last-""words'\r`)
      await until('them to go', () => ids.every((id) => atExit.has(id)), 20_000)
      for (const id of ids) expect(atExit.get(id)!.trimEnd().endsWith('last-words')).toBe(true)
    }
    expect(readdirSync(join(rig.dir, 'screens'))).toEqual([])
    await rig.end()
  }, 90_000)
})
