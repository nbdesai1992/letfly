/**
 * Feeds output into the hosts' copies of each screen, a small piece at a time
 * and in turns, so one noisy terminal can never hold up the others or typing.
 */
export interface Feedable {
  /** Terminals someone is looking at go first. */
  readonly watched: boolean
  next(max: number): Uint8Array | null
  parse(bytes: Uint8Array, done: () => void): void
}

const PIECE = 16 * 1024

export class Feeder {
  private ring: Feedable[] = []
  private busy = false

  want(t: Feedable): void {
    if (!this.ring.includes(t)) this.ring.push(t)
    if (!this.busy) {
      this.busy = true
      setImmediate(this.turn)
    }
  }

  drop(t: Feedable): void {
    this.ring = this.ring.filter((x) => x !== t)
  }

  private turn = (): void => {
    const i = Math.max(0, this.ring.findIndex((t) => t.watched))
    const t = this.ring[i]
    if (!t) {
      this.busy = false
      return
    }
    this.ring.splice(i, 1)
    const piece = t.next(PIECE)
    if (!piece) {
      setImmediate(this.turn)
      return
    }
    // Back of the line. A watched terminal still goes before the unwatched ones.
    this.ring.push(t)
    t.parse(piece, () => setImmediate(this.turn))
  }
}
