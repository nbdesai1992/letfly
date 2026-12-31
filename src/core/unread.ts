/**
 * When something finished counts as read. Being visible in a corner of the desk
 * is never enough. You have to be there, with that terminal picked, at its end.
 */
export interface Look {
  /** The window is the one in front. */
  front: boolean
  /** This terminal is the one picked, and its text is showing. */
  picked: boolean
  /** The end of the output is on screen. */
  atEnd: boolean
  /** A full-screen program is showing. It has no scrollback, so "at the end" would always be true. */
  full: boolean
}

/** With nobody touching the Mac for this many seconds, nobody is reading. */
export const AWAY = 60
export const AT_END = 1500
export const FULL_SCREEN = 3000

export class Eyes {
  private since: number | null = null

  /** Call often. True once it counts as read. */
  look(l: Look, now: number): boolean {
    const on = l.front && l.picked && (l.full || l.atEnd)
    if (!on) {
      this.since = null
      return false
    }
    this.since ??= now
    return now - this.since >= (l.full ? FULL_SCREEN : AT_END)
  }

  /** The first key pressed in a full-screen program also counts: you are clearly there. */
  key(l: Look): boolean {
    return l.full && l.front && l.picked
  }

  /** Something new finished. Start the wait again. */
  reset(): void {
    this.since = null
  }
}
