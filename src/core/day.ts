/**
 * The record of a day, and what it adds up to. The record holds times, folders and
 * terminals. Never what was typed, what came back, or the name of a file.
 */
export type Happening = 'started' | 'asked' | 'answered' | 'finished' | 'read' | 'needs_you' | 'done' | 'closed' | 'sent_to_background' | 'put_on_desk'
/** Locked and unlocked, then asleep and awake. Off, and ended without a word, count as asleep. Agents work on behind a lock screen, and nothing works while the Mac sleeps. */
export type Away = 'away' | 'here' | 'asleep' | 'awake'

export interface Entry {
  at: number
  event: Happening | Away
  folder?: string
  terminal?: string
  from?: string
}

/** One line of the file. The time is written the way a person would read it, with its zone. */
export function writeEntry(e: Entry): string {
  return `${JSON.stringify({ at: local(e.at), ...(e.folder !== undefined ? { folder: e.folder } : {}), ...(e.terminal ? { terminal: e.terminal } : {}), event: e.event, ...(e.from ? { started_from: e.from } : {}) })}\n`
}

const two = (n: number): string => String(Math.abs(n)).padStart(2, '0')
/** 2026-12-31T14:05:09-08:00 */
export function local(at: number): string {
  const d = new Date(at)
  const off = -d.getTimezoneOffset()
  return `${dateOf(at)}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}${off < 0 ? '-' : '+'}${two(Math.trunc(off / 60))}:${two(off % 60)}`
}

/** The local date, which names the file. */
export function dateOf(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** Midnight to midnight, local time. Days when the clocks change are 23 or 25 hours long. */
export function bounds(date: string): { from: number; to: number } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return { from: new Date(y, m - 1, d).getTime(), to: new Date(y, m - 1, d + 1).getTime() }
}

export const nextDate = (date: string, by: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return dateOf(new Date(y, m - 1, d + by, 12).getTime())
}

const EVENTS: readonly string[] = ['started', 'asked', 'answered', 'finished', 'read', 'needs_you', 'done', 'closed', 'sent_to_background', 'put_on_desk', 'away', 'here', 'asleep', 'awake'] satisfies (Happening | Away)[]

/** Lines that make no sense are left out. Several hosts can write at once, so the order is by time. */
export function readEntries(text: string): Entry[] {
  const out: Entry[] = []
  for (const l of text.split('\n')) {
    if (!l) continue
    try {
      const o = JSON.parse(l) as Record<string, unknown>
      const at = Date.parse(String(o.at))
      if (!Number.isFinite(at) || !EVENTS.includes(String(o.event))) continue
      out.push({
        at,
        event: o.event as Entry['event'],
        ...(typeof o.folder === 'string' ? { folder: o.folder } : {}),
        ...(typeof o.terminal === 'string' ? { terminal: o.terminal } : {}),
        ...(typeof o.started_from === 'string' ? { from: o.started_from } : {})
      })
    } catch {}
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Working, finished and not read, read and not answered, needs you. */
export type Bar = 'work' | 'back' | 'read' | 'ask'
export interface Segment {
  kind: Bar
  from: number
  to: number
  /** Milliseconds that count: with the Mac awake, and for anything but work, also unlocked. */
  awake: number
  /** The part worth drawing: without sleep at either end, and without the hours after something was read. */
  drawn: [number, number]
}

export interface DayRow {
  terminal: string
  folder: string
  startedFrom: string | null
  segments: Segment[]
}

export interface Day {
  date: string
  from: number
  to: number
  folders: { folder: string; rows: DayRow[]; most: number }[]
  /** Finished work waiting to be read, only while you could have read it. */
  waited: number
  /** Work, only while the Mac was awake to do it. */
  worked: number
  terminals: number
}

const BECOMES: Partial<Record<Entry['event'], Bar | null>> = { started: null, asked: 'work', answered: 'work', finished: 'back', read: 'read', needs_you: 'ask', done: null, closed: null }

/**
 * One day from its entries, and from earlier ones for whatever was still going on at
 * midnight. `now` ends anything that has not ended.
 */
export function readDay(date: string, entries: Entry[], now: number): Day {
  const { from, to } = bounds(date)
  const end = Math.min(to, Math.max(from, now))
  const rows = new Map<string, DayRow & { open: { kind: Bar; from: number } | null }>()
  const asleep = new Gaps('asleep', 'awake')
  const locked = new Gaps('away', 'here')

  const row = (e: Entry): (DayRow & { open: { kind: Bar; from: number } | null }) => {
    let r = rows.get(e.terminal!)
    if (!r) rows.set(e.terminal!, (r = { terminal: e.terminal!, folder: e.folder ?? '', startedFrom: null, segments: [], open: null }))
    return r
  }
  const close = (r: ReturnType<typeof row>, at: number): void => {
    if (!r.open) return
    const [a, b] = [Math.max(r.open.from, from), Math.min(at, end)]
    if (b > a) r.segments.push({ kind: r.open.kind, from: a, to: b, awake: 0, drawn: [a, b] })
    r.open = null
  }

  for (const e of entries) {
    if (e.at >= end) break
    if (asleep.hear(e) || locked.hear(e)) continue
    if (e.terminal) {
      const r = row(e)
      if (e.folder) r.folder = e.folder
      if (e.from) r.startedFrom = e.from
      if (!(e.event in BECOMES)) continue
      const kind = BECOMES[e.event]!
      // Asking while it works is still one stretch of work.
      if (kind && r.open?.kind === kind) continue
      close(r, e.at)
      if (kind) r.open = { kind, from: e.at }
    }
  }
  const off = asleep.until(end)
  const gone = union([...off, ...locked.until(end)])
  for (const r of rows.values()) {
    close(r, end)
    for (const s of r.segments) {
      const gaps = s.kind === 'work' ? off : gone
      s.awake = s.to - s.from - gaps.reduce((n, g) => n + Math.max(0, Math.min(g.to, s.to) - Math.max(g.from, s.from)), 0)
      const first = gaps.find((g) => g.from <= s.from && g.to > s.from)?.to ?? s.from
      const last = gaps.find((g) => g.from < s.to && g.to >= s.to)?.from ?? s.to
      // Something read and then left alone stretches the page to midnight, or from it, and says nothing.
      s.drawn = s.kind !== 'read' ? [Math.min(first, s.to), Math.max(last, s.from)] : s.from === from ? [s.to, s.to] : [s.from, s.to === end ? s.from : s.to]
      if (s.drawn[0] > s.drawn[1]) s.drawn = [s.to, s.to]
    }
  }

  const shown = [...rows.values()].filter((r) => r.segments.length)
  const folders = [...new Set(shown.map((r) => r.folder))].map((folder) => {
    const own = shown.filter((r) => r.folder === folder).sort((a, b) => a.segments[0]!.from - b.segments[0]!.from)
    return { folder, rows: own.map(({ open: _open, ...r }) => r), most: together(own.flatMap((r) => r.segments.filter((s) => s.kind === 'work'))) }
  })
  const total = (kind: Bar, how: (s: Segment) => number): number => shown.reduce((n, r) => n + r.segments.filter((s) => s.kind === kind).reduce((m, s) => m + how(s), 0), 0)
  return { date, from, to: end, folders, waited: total('back', (s) => s.awake), worked: total('work', (s) => s.awake), terminals: shown.length }
}

interface Gap {
  from: number
  to: number
}
/** Stretches between two kinds of line. Several hosts can each write them, so a second start changes nothing. */
class Gaps {
  private all: Gap[] = []
  private open: number | null = null
  constructor(
    private starts: Entry['event'],
    private ends: Entry['event']
  ) {}
  hear(e: Entry): boolean {
    if (e.event === this.starts) this.open ??= e.at
    else if (e.event === this.ends) {
      if (this.open !== null) this.all.push({ from: this.open, to: e.at })
      this.open = null
    } else return false
    return true
  }
  until(end: number): Gap[] {
    return union(this.open === null ? this.all : [...this.all, { from: this.open, to: end }])
  }
}
/** The same time is never taken off twice. */
function union(all: Gap[]): Gap[] {
  const out: Gap[] = []
  for (const g of all.toSorted((a, b) => a.from - b.from)) {
    const last = out.at(-1)
    if (last && g.from <= last.to) last.to = Math.max(last.to, g.to)
    else out.push({ ...g })
  }
  return out
}

/** How many were going at once, at the most. */
function together(all: Segment[]): number {
  return all.reduce((most, a) => Math.max(most, all.filter((b) => b.from <= a.from && b.to > a.from).length), 0)
}

/** Where to draw from and to, on whole hours, and where to put the labels. */
export function axis(day: Day): { from: number; to: number; ticks: number[] } {
  const all = day.folders.flatMap((f) => f.rows.flatMap((r) => r.segments))
  if (!all.length) return { from: day.from, to: day.to, ticks: [] }
  const HOUR = 3_600_000
  // Hours are counted from the day's own midnight, so they are right on days when the clocks change.
  const floor = (t: number): number => day.from + Math.floor((t - day.from) / HOUR) * HOUR
  // An hour that has only just begun is still drawn, and never one past the end of the day.
  const from = Math.min(floor(Math.min(...all.map((s) => s.drawn[0]))), floor(day.to - 1))
  const last = Math.max(...all.map((s) => s.drawn[1]))
  const to = Math.max(floor(last - 1) + HOUR, from + HOUR)
  const hours = Math.round((to - from) / HOUR)
  const step = [1, 2, 3, 4, 6].find((n) => hours / n <= 8) ?? 6
  return { from, to, ticks: Array.from({ length: Math.floor(hours / step) + 1 }, (_, i) => from + i * step * HOUR) }
}
