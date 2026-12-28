import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join, dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { frameJson, FrameReader, type FromHost } from '../../src/core/protocol'
import type { HostRecord } from '../../src/host/server'
import { Rig, sleep, source, until } from './kit'

const records = (dir: string): HostRecord[] =>
  readdirSync(join(dir, 'run')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, 'run', f), 'utf8')))

const COUNT = `i=0; while :; do i=$((i+1)); echo "n$i"; sleep 0.02; done`

describe('surviving', () => {
  it('keeps the same program running, with nothing missed, after the app goes away and comes back', async () => {
    const a = new Rig()
    const id = await a.open()
    await a.watch(id)
    a.type(id, COUNT + '\r')
    await until('counting', () => a.text(id).includes('\nn20'))
    const pid = a.info(id).pid
    a.hosts.disconnect()
    await sleep(500)

    const b = new Rig({ dir: a.dir })
    const terms = await b.hosts.adopt()
    expect(terms.map((t) => t.pid)).toEqual([pid])
    await b.watch(id)
    const seen = (): number[] => [...b.text(id).matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
    await until('more numbers', () => (seen().at(-1) ?? 0) > 60)
    const nums = seen()
    expect(nums).toEqual(Array.from({ length: nums.length }, (_, i) => i + 1))
    await b.end()
  })

  it('gives a newer build its own host, and the old one leaves when its last terminal closes', async () => {
    const other = mkdtempSync('/tmp/lb-')
    cpSync(dirname(source.script), join(other, 'main'), { recursive: true })
    const newer = { ...source, script: join(other, 'main/host.js') }
    writeFileSync(newer.script, readFileSync(newer.script, 'utf8') + '\n// a newer build\n')
    writeFileSync(join(other, 'package.json'), '{"type":"module"}')
    cpSync(join(dirname(source.resources), 'node_modules/node-pty'), join(other, 'node_modules/node-pty'), { recursive: true })

    const a = new Rig()
    const old = await a.open({ id: 'old' })
    const oldHost = records(a.dir)[0]!.pid
    a.hosts.disconnect()

    const b = new Rig({ dir: a.dir, src: newer })
    await b.hosts.adopt()
    expect(b.hosts.terms.map((t) => t.id)).toEqual(['old'])
    await b.open({ id: 'new' })
    expect(new Set(records(a.dir).map((r) => r.pid)).size).toBe(2)
    expect(b.hosts.of('new')!.record.pid).not.toBe(oldHost)
    expect(await b.run(old, 'echo still here')).toMatchObject({ code: 0 })
    b.hosts.of(old)!.send({ t: 'close', id: old })
    await until('the old host to leave', () => records(a.dir).length === 1)
    expect(records(a.dir)[0]!.pid).not.toBe(oldHost)
    await b.end()
  })

  it('starts a fresh host after a new login, and keeps the old terminals', async () => {
    const a = new Rig({ identity: 'boot|login-1' })
    await a.open({ id: 'before' })
    a.hosts.disconnect()
    const b = new Rig({ dir: a.dir, identity: 'boot|login-2' })
    await b.hosts.adopt()
    await b.open({ id: 'after' })
    expect(b.hosts.of('after')!.record.pid).not.toBe(b.hosts.of('before')!.record.pid)
    await b.end()
  })

  it('says which terminals were lost when a host dies', async () => {
    const a = new Rig()
    await a.open({ id: 'x' })
    let lost: string[] = []
    a.hosts.onLost = (ids) => (lost = ids)
    process.kill(a.hosts.of('x')!.record.pid, 'SIGKILL')
    await until('the loss', () => lost.length === 1)
    expect(lost).toEqual(['x'])
    const fresh = await a.open({ id: 'y' })
    expect(await a.run(fresh, 'true')).toMatchObject({ code: 0 })
    await a.end()
  })

  it('saves old text for after a reboot, and shows it above a fresh shell', async () => {
    const a = new Rig()
    const id = await a.open()
    await a.run(id, 'echo words-from-before')
    a.hosts.disconnect()
    const file = join(a.dir, 'screens', `${id}.txt`)
    await until('the saved screen', () => existsSync(file) && readFileSync(file, 'utf8').includes('words-from-before'))
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const b = new Rig({ dir: a.dir })
    await b.hosts.adopt()
    await b.open({ id: 'again', restore: readFileSync(file, 'utf8') + '\r\n-- restarted --\r\n' })
    await b.watch('again')
    await until('the old words', () => b.text('again').includes('words-from-before'))
    expect(b.text('again').indexOf('words-from-before')).toBeLessThan(b.text('again').indexOf('-- restarted --'))
    await b.end()
  })
})

describe('the private socket', () => {
  it('is readable only by the user and refuses a wrong token', async () => {
    const a = new Rig()
    await a.open()
    const rec = records(a.dir)[0]!
    expect(statSync(rec.socketPath).mode & 0o777).toBe(0o600)
    expect(statSync(join(a.dir, 'run')).mode & 0o777).toBe(0o700)
    const answer = await new Promise<FromHost>((resolve) => {
      const s = connect(rec.socketPath)
      const r = new FrameReader<FromHost>()
      s.on('connect', () => s.write(frameJson({ t: 'hello', v: 1, token: 'f'.repeat(64) })))
      s.on('data', (d) => {
        const f = r.push(d)[0]
        if (f?.kind === 'json') resolve(f.msg)
      })
    })
    expect(answer.t).toBe('refused')
    await a.end()
  })
})
