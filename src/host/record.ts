import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { dateOf, readEntries, writeEntry, type Entry } from '../core/day'
import { folderName, rootOf } from '../core/names'

/** Longer than this between two beats, and the Mac was asleep. */
const ASLEEP = 60_000
/** How often to note that we are still here. */
const NOTE = 30_000

/**
 * Writes one small line for each thing that happens, in one plain file per day.
 * Times, folder names and terminals. There is no way to hand it anything else.
 */
export class Recorder {
  /** Nothing is written until the app has said that it may be. */
  private on = false
  private roots: string[] = []
  private beatAt = Date.now()
  private notedAt = 0
  /** Null until someone has looked. */
  private locked: boolean | null = null
  private dir: string

  constructor(
    dataDir: string,
    private home: string
  ) {
    this.dir = join(dataDir, 'record')
  }

  about(roots: string[], on: boolean): void {
    this.roots = roots.filter((r) => typeof r === 'string')
    const was = this.on
    this.on = on
    if (on && !was) this.wake()
  }
  get writing(): boolean {
    return this.on
  }

  write(event: Entry['event'], t?: { id: string; cwd: string }, from?: string | null, at = Date.now()): void {
    if (!this.on) return
    // The open folder it belongs to, or its own when it is somewhere else.
    const folder = t ? folderName(rootOf(t.cwd, this.roots) ?? t.cwd, this.home) : undefined
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      // Several hosts can write to the same file. One short line at a time never mixes.
      appendFileSync(join(this.dir, `${dateOf(at)}.jsonl`), writeEntry({ at, event, ...(folder !== undefined ? { folder } : {}), ...(t ? { terminal: t.id } : {}), ...(from ? { from } : {}) }), { mode: 0o600 })
    } catch {}
  }

  /** The screen was locked or unlocked, or someone looked and this is how it is. */
  lock(on: boolean, at = Date.now()): void {
    // Waking up is often the first anyone hears of a sleep.
    this.beat(at)
    if (on === this.locked) return
    const first = this.locked === null
    this.locked = on
    // The Mac may have been switched off while it was locked, with nobody left to write the end of that.
    if (on || !first || this.leftLocked()) this.write(on ? 'away' : 'here', undefined, null, at)
  }

  private leftLocked(): boolean {
    try {
      const days = readdirSync(this.dir).filter((f) => f.endsWith('.jsonl')).sort().slice(-8).reverse()
      for (const d of days) {
        const last = readEntries(readFileSync(join(this.dir, d), 'utf8')).findLast((e) => e.event === 'away' || e.event === 'here')
        if (last) return last.event === 'away'
      }
    } catch {}
    return false
  }

  /** If nobody has been here for a while, the Mac was off, or everything had ended. */
  private wake(now = Date.now()): void {
    let seen = NaN
    try {
      seen = Number(readFileSync(join(this.dir, '.here'), 'utf8'))
    } catch {}
    if (seen > 0 && now - seen >= ASLEEP) this.slept(seen, now)
    this.beatAt = now
    this.note(now)
  }

  /** Call every few seconds. A long gap means the Mac slept, which nobody else would tell us. */
  beat(now = Date.now()): void {
    const was = this.beatAt
    this.beatAt = now
    if (now - was >= ASLEEP) this.slept(was, now)
    if (Math.abs(now - this.notedAt) >= NOTE) this.note(now)
  }

  private slept(from: number, to: number): void {
    this.write('asleep', undefined, null, from)
    this.write('awake', undefined, null, to)
  }

  /** When we were last here, for the next one to find. */
  note(now = Date.now()): void {
    this.notedAt = now
    if (!this.on) return
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(this.dir, '.here'), String(now), { mode: 0o600 })
    } catch {}
  }

  /** With no window open, nobody tells us about the lock screen either. */
  checkLock(): void {
    execFile('/usr/sbin/ioreg', ['-n', 'Root', '-d1', '-a'], { maxBuffer: 1 << 22, timeout: 5000 }, (e, out) => {
      if (!e) this.lock(/CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out))
    })
  }
}
