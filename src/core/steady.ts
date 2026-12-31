/**
 * Noticing a terminal host that has stopped answering, and how often to start
 * one that keeps crashing. The timings are the ones VS Code settled on
 * (MIT, microsoft/vscode, src/vs/platform/terminal/common/terminal.ts).
 */
export const BEAT = 5000
/** One and a bit beats, then one more. */
export const SILENCE = 11_000
/** A host we have only just reached gets longer. */
export const CONNECTING = 20_000
/** Longest wait for a new terminal, once the host is running. */
export const CREATE = 5000
export const RESTARTS = 6
const QUIET = 10 * 60_000
/** Checks run every second. One this late means the Mac slept, or we were held up ourselves. */
const LATE = 4000

/** Listens for one host. Time the Mac was asleep is never held against it. */
export class Listener {
  silent = false
  private heardAt: number
  private tickAt: number

  constructor(now: number) {
    // Until it first speaks. After that it is held to the same 11 seconds as any other.
    this.heardAt = now + CONNECTING - SILENCE
    this.tickAt = now
  }

  /** Something arrived. True when that ends a silence. */
  heard(now: number): boolean {
    this.heardAt = now
    const back = this.silent
    this.silent = false
    return back
  }

  /** Call every second. True when a silence begins. */
  tick(now: number): boolean {
    if (now - this.tickAt > LATE) this.heardAt = Math.max(this.heardAt, now)
    this.tickAt = now
    if (this.silent || now - this.heardAt < SILENCE) return false
    this.silent = true
    return true
  }
}

/** Six tries at a host that keeps crashing, then stop. Ten quiet minutes start the count again. */
export class Restarts {
  private count = 0
  private last = -Infinity

  allow(now: number): boolean {
    if (now - this.last > QUIET) this.count = 0
    this.last = now
    return ++this.count <= RESTARTS
  }
}
