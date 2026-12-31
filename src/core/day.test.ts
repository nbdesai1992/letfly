import { afterAll, describe, expect, it } from 'vitest'
import { axis, bounds, dateOf, local, nextDate, readDay, readEntries, writeEntry, type Entry } from './day'

const zone = process.env.TZ
process.env.TZ = 'America/Los_Angeles'
afterAll(() => void (process.env.TZ = zone))

const D = '2026-01-15'
const at = (h: number, m = 0, date = D): number => bounds(date).from + (h * 60 + m) * 60_000
const e = (t: number, terminal: string, event: Entry['event'], folder = 'blog', from?: string): Entry => ({ at: t, event, terminal, folder, ...(from ? { from } : {}) })
const min = (n: number): number => n * 60_000

describe('the record', () => {
  it('is one plain line for each thing, in local time', () => {
    const line = writeEntry({ at: at(14, 5), event: 'asked', folder: 'blog', terminal: 't1', from: 't0' })
    expect(line).toBe('{"at":"2026-01-15T14:05:00-08:00","folder":"blog","terminal":"t1","event":"asked","started_from":"t0"}\n')
    expect(readEntries(line + writeEntry({ at: at(15), event: 'away' }))).toEqual([{ at: at(14, 5), event: 'asked', folder: 'blog', terminal: 't1', from: 't0' }, { at: at(15), event: 'away' }])
  })
  it('survives damage, and lines written out of order', () => {
    const text = `${writeEntry(e(at(2), 'b', 'read'))}{"at":"20\nnull\n{"at":"2026-01-15T01:00:00-08:00","event":"typed_password"}\n${writeEntry(e(at(1), 'a', 'asked'))}`
    expect(readEntries(text).map((x) => x.terminal)).toEqual(['a', 'b'])
  })
  it('knows its own date, whatever the hour', () => {
    expect(dateOf(at(23, 59))).toBe(D)
    expect(dateOf(at(24))).toBe('2026-01-16')
    expect([nextDate('2026-03-01', -1), nextDate('2026-12-31', 1)]).toEqual(['2026-02-28', '2027-01-01'])
    process.env.TZ = 'Asia/Kolkata'
    expect(local(Date.UTC(2026, 0, 1))).toBe('2026-01-01T05:30:00+05:30')
    process.env.TZ = 'America/Los_Angeles'
  })
})

describe('a day', () => {
  it('turns events into stretches, by folder and terminal', () => {
    const day = readDay(D, [
      e(at(9), 'a', 'asked'), e(at(9, 5), 'a', 'asked'), e(at(9, 20), 'a', 'finished'), e(at(10), 'a', 'read'), e(at(10, 30), 'a', 'asked'), e(at(10, 40), 'a', 'needs_you'), e(at(10, 50), 'a', 'answered'), e(at(11), 'a', 'finished'), e(at(11), 'a', 'done'),
      e(at(10, 35), 'b', 'started', 'blog', 'a'), e(at(10, 35), 'b', 'asked'), e(at(10, 45), 'b', 'closed'), e(at(12), 'c', 'sent_to_background', 'shop'), e(at(12), 'd', 'asked', 'shop'), e(at(12, 30), 'd', 'finished', 'shop')
    ], at(13))
    expect(day.folders.map((f) => [f.folder, f.most, f.rows.map((r) => r.terminal)])).toEqual([['blog', 2, ['a', 'b']], ['shop', 1, ['d']]])
    expect(day.folders[0]!.rows[0]!.segments.map((s) => [s.kind, (s.from - at(0)) / min(1), (s.to - s.from) / min(1)])).toEqual([['work', 540, 20], ['back', 560, 40], ['read', 600, 30], ['work', 630, 10], ['ask', 640, 10], ['work', 650, 10]])
    expect(day.folders[0]!.rows[1]!.startedFrom).toBe('a')
    expect({ waited: day.waited / min(1), worked: day.worked / min(1), terminals: day.terminals }).toEqual({ waited: 40 + 30, worked: 20 + 10 + 10 + 10 + 30, terminals: 3 })
  })
  it('does not count a night as waiting', () => {
    const list = [e(at(17), 'a', 'asked'), e(at(17, 30), 'a', 'finished'), { at: at(18), event: 'away' as const }, { at: at(18, 10), event: 'away' as const }, { at: at(19), event: 'here' as const }, e(at(19, 5), 'a', 'read')]
    const day = readDay(D, list, at(20))
    expect(day.waited).toBe(min(35))
    // Still locked when the page is opened.
    expect(readDay(D, list.slice(0, 3), at(23)).waited).toBe(min(30))
    expect(readDay(D, [{ at: at(1), event: 'here' }], at(23)).waited).toBe(0)
  })
  it('counts work behind a lock screen, and nothing while the Mac sleeps', () => {
    const both = (event: Entry['event'], t: number): Entry => ({ at: t, event })
    const list = [e(at(17), 'a', 'asked'), both('away', at(17, 10)), both('asleep', at(18)), both('asleep', at(18, 1)), both('awake', at(20)), both('awake', at(20, 1)), e(at(20, 30), 'a', 'finished'), both('here', at(21)), e(at(21, 5), 'a', 'read')]
    // Two hosts wrote the same sleep, a minute apart.
    expect(readDay(D, list, at(22))).toMatchObject({ worked: min(60 + 30), waited: min(5) })
    // Asleep and locked at once is only taken off once.
    expect(readDay(D, [e(at(9), 'a', 'finished'), both('away', at(10)), both('asleep', at(11)), both('awake', at(12)), both('here', at(13))], at(14)).waited).toBe(min(120))
  })
  it('ends whatever was going on when its terminal starts again', () => {
    const list = [e(at(9), 'a', 'asked'), e(at(9), 'b', 'finished'), { at: at(10), event: 'asleep' as const }, { at: at(20), event: 'awake' as const }, e(at(20), 'a', 'started'), e(at(20), 'b', 'started')]
    expect(readDay(D, list, at(24))).toMatchObject({ worked: min(60), waited: min(60) })
    expect(readDay('2026-01-16', list, at(48))).toMatchObject({ worked: 0, waited: 0, terminals: 0 })
  })
  it('cuts work at midnight, and each day gets its own part', () => {
    const night = [e(at(23, 30), 'a', 'asked'), e(at(24, 20), 'a', 'finished'), e(at(24, 50), 'a', 'read')]
    expect(readDay(D, night, at(30))).toMatchObject({ worked: min(30), waited: 0 })
    expect(readDay('2026-01-16', night, at(30))).toMatchObject({ worked: min(20), waited: min(30) })
    // Two days later it is still read and not answered.
    expect(readDay('2026-01-17', night, at(72)).folders[0]!.rows[0]!.segments).toEqual([expect.objectContaining({ kind: 'read', from: at(48), to: at(72) })])
  })
  it('ends what is still going on at the moment you look', () => {
    expect(readDay(D, [e(at(9), 'a', 'asked')], at(9, 12)).worked).toBe(min(12))
    expect(readDay(D, [e(at(9), 'a', 'asked')], at(8)).worked).toBe(0)
    expect(readDay(D, [], at(9))).toMatchObject({ folders: [], waited: 0, terminals: 0 })
  })
  it('is right on the days the clocks change', () => {
    const [spring, autumn] = [bounds('2026-03-08'), bounds('2026-11-01')]
    expect([(spring.to - spring.from) / min(60), (autumn.to - autumn.from) / min(60)]).toEqual([23, 25])
    const long = (d: string) => readDay(d, [{ at: bounds(d).from, event: 'asked', terminal: 'a', folder: 'x' }], bounds(d).to + 1).worked / min(60)
    expect([long('2026-03-08'), long('2026-11-01')]).toEqual([23, 25])
    // The hour that happens twice is two different hours in the file.
    const first = autumn.from + min(90)
    expect([local(first), local(first + min(60))]).toEqual(['2026-11-01T01:30:00-07:00', '2026-11-01T01:30:00-08:00'])
    expect(readEntries(writeEntry(e(first + min(60), 'a', 'read')) + writeEntry(e(first, 'a', 'asked'))).map((x) => x.event)).toEqual(['asked', 'read'])
  })
  it('is drawn on whole hours, with room for the labels', () => {
    const a = axis(readDay(D, [e(at(9, 20), 'a', 'asked'), e(at(11, 5), 'a', 'done')], at(13)))
    expect([(a.from - at(0)) / min(60), (a.to - at(0)) / min(60), a.ticks.length]).toEqual([9, 12, 4])
    const b = axis(readDay(D, [e(at(1), 'a', 'asked')], at(24)))
    expect(b.ticks.length).toBeLessThan(10)
    expect(axis(readDay(D, [], at(9))).ticks).toEqual([])
    const span = (all: Entry[], now = at(24)): number[] => {
      const x = axis(readDay(D, all, now))
      return [(x.from - at(0)) / min(60), (x.to - at(0)) / min(60)]
    }
    // Read and left alone, before and after: the hours of work fill the page.
    expect(span([e(at(-3), 'a', 'asked'), e(at(-2), 'a', 'read'), e(at(9, 10), 'a', 'asked'), e(at(10), 'a', 'finished'), e(at(13, 5), 'a', 'read')])).toEqual([9, 14])
    // Waiting overnight counts from when the Mac woke up, and until it slept.
    expect(span([e(at(-3), 'a', 'finished'), { at: at(-2), event: 'away' }, { at: at(8, 30), event: 'here' }, e(at(9), 'a', 'read'), e(at(9), 'a', 'asked'), e(at(17), 'a', 'finished'), { at: at(18, 30), event: 'away' }])).toEqual([8, 19])
    // Nothing but something read yesterday still makes a page.
    expect(span([e(at(-3), 'a', 'read')])).toEqual([23, 24])
    // Asleep the whole time it waited.
    expect(span([e(at(-3), 'a', 'finished'), { at: at(-2), event: 'away' }, e(at(10), 'b', 'asked'), e(at(11), 'b', 'done')])).toEqual([10, 24])
    expect(axis(readDay(D, [e(at(9), 'a', 'asked')], at(9, 1))).to - at(9)).toBe(min(60))
  })
})
