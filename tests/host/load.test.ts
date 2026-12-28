import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Rig, sleep, until } from './kit'

let rig: Rig
beforeAll(() => void (rig = new Rig()))
afterAll(() => rig.end())

const rss = (pid: number) => Number(execFileSync('/bin/ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024
const ptys = (pid: number) =>
  execFileSync('/usr/sbin/lsof', ['-p', String(pid)], { encoding: 'utf8' }).split('\n').filter((l) => /\/dev\/(ptmx|ttys)/.test(l)).length

describe('under load', () => {
  it('stays small and quick while a background terminal prints without end', async () => {
    const quiet = await rig.open()
    await rig.watch(quiet)
    const loud = await rig.open()
    const pid = rig.hosts.of(loud)!.record.pid
    rig.type(loud, 'yes\r')
    await sleep(2500)
    const a = rss(pid)
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      const want = `k${i}`
      const t0 = performance.now()
      rig.type(quiet, want)
      await until('the echo', () => rig.text(quiet).includes(want), 2000)
      times.push(performance.now() - t0)
      rig.type(quiet, '\x15')
      await sleep(20)
    }
    await sleep(1500)
    const b = rss(pid)
    times.sort((x, y) => x - y)
    console.log(`echo beside a flood: typical ${times[20]!.toFixed(1)} ms, worst ${times.at(-1)!.toFixed(1)} ms. Memory ${a.toFixed(0)} then ${b.toFixed(0)} MB`)
    expect(times[20]!).toBeLessThan(60)
    expect(b - a).toBeLessThan(60)
    rig.type(loud, '\x03')
  })

  it('gives every system handle back after 200 terminals', async () => {
    const keep = await rig.open()
    const pid = rig.hosts.of(keep)!.record.pid
    const before = ptys(pid)
    for (let round = 0; round < 10; round++) {
      const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => rig.open({ id: `r${round}-${i}` })))
      for (const id of ids) rig.hosts.of(id)!.send({ t: 'close', id })
      await until('them to close', () => ids.every((id) => rig.exits.has(id)))
    }
    await sleep(200)
    expect(ptys(pid)).toBe(before)
  }, 60_000)
})
