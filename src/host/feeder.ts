/**
 * Feeds output into the hosts' copies of each screen, a small piece at a time
 * and in turns, so one noisy terminal can never hold up the others or typing.
 */
export interface Feedable {
  /** On screen now, or about to be. */
  readonly front: boolean
  next(max: number): Uint8Array | null
  parse(bytes: Uint8Array, done: () => void): void
}

const PIECE = 16 * 1024

export class Feeder {
  private ring: Feedable[] = []
  private busy = false
  private frontNext = true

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
    // One turn for what is on screen, one for the rest, so neither can shut the other out.
    const want = this.frontNext
    this.frontNext = !want
    const i = Math.max(0, this.ring.findIndex((t) => t.front === want))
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
    // Back of the line.
    this.ring.push(t)
    t.parse(piece, () => setImmediate(this.turn))
  }
}
