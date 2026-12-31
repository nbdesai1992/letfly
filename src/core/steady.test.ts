import { describe, expect, it } from 'vitest'
import { CONNECTING, Listener, Restarts, SILENCE } from './steady'

/** Ticks once a second from `from` to `to`, and says when a silence began. */
const run = (l: Listener, from: number, to: number): number | null => {
  for (let t = from; t <= to; t += 1000) if (l.tick(t)) return t
  return null
}

describe('a host that stops answering', () => {
  it('is noticed after 11 seconds, once', () => {
    const l = new Listener(0)
    l.heard(30_000)
    // Catch the ticks up without a gap, as the timer would.
    expect(run(l, 1000, 30_000)).toBeNull()
    expect(run(l, 31_000, 60_000)).toBe(30_000 + SILENCE)
    expect(run(l, 42_000, 60_000)).toBeNull()
    expect(l.silent).toBe(true)
    expect(l.heard(61_000)).toBe(true)
    expect(l.heard(62_000)).toBe(false)
  })
  it('gets 20 seconds until it first speaks, and 11 from then on', () => {
    expect(run(new Listener(0), 1000, 60_000)).toBe(CONNECTING)
    const l = new Listener(0)
    l.heard(1000)
    expect(run(l, 1000, 60_000)).toBe(1000 + SILENCE)
  })
  it('is not blamed for the Mac sleeping', () => {
    const l = new Listener(0)
    l.heard(20_000)
    expect(run(l, 1000, 25_000)).toBeNull()
    // Asleep for an hour. The next tick is late, and starts the wait again.
    const woke = 25_000 + 3_600_000
    expect(l.tick(woke)).toBe(false)
    expect(run(l, woke + 1000, woke + 60_000)).toBe(woke + SILENCE)
  })
})

describe('a host that keeps crashing', () => {
  it('is started six times, not seven', () => {
    const r = new Restarts()
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => r.allow(n * 1000))).toEqual([true, true, true, true, true, true, false, false])
  })
  it('gets a fresh count after ten quiet minutes', () => {
    const r = new Restarts()
    for (let i = 0; i < 7; i++) r.allow(i)
    expect(r.allow(5 * 60_000)).toBe(false)
    expect(r.allow(5 * 60_000 + 10 * 60_000 + 1)).toBe(true)
  })
})
