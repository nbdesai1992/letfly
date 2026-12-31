import { appendFileSync, mkdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { dateOf, writeEntry, type Entry } from '../core/day'
import { folderName, rootOf } from '../core/names'

/** Longer than this between two beats, and the Mac was asleep. */
const ASLEEP = 60_000

/**
 * Writes one small line for each thing that happens, in one plain file per day.
 * Times, folder names and terminals. There is no way to hand it anything else.
 */
export class Recorder {
  private on = true
  private roots: string[] = []
  private beatAt = Date.now()
  private locked = false
  private dir: string

  constructor(
    dataDir: string,
    private home: string
  ) {
    this.dir = join(dataDir, 'record')
  }

  about(roots: string[], on: boolean): void {
    this.roots = roots.filter((r) => typeof r === 'string')
    this.on = on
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

  lock(on: boolean, at = Date.now()): void {
    if (on === this.locked) return
    this.locked = on
    this.write(on ? 'away' : 'here', undefined, null, at)
  }

  /** Call every few seconds. A long gap means the Mac slept, which nobody else would tell us. */
  beat(now = Date.now()): void {
    const was = this.beatAt
    this.beatAt = now
    if (now - was < ASLEEP || this.locked) return
    this.write('away', undefined, null, was)
    this.write('here', undefined, null, now)
  }

  /** With no window open, nobody tells us about the lock screen either. */
  checkLock(): void {
    execFile('/usr/sbin/ioreg', ['-n', 'Root', '-d1', '-a'], { maxBuffer: 1 << 22, timeout: 5000 }, (e, out) => {
      if (!e) this.lock(/CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out))
    })
  }
}
