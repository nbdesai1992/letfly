import { open } from 'node:fs/promises'
import { SessionReader } from '../core/session'

/** Reads a session file as it grows, a piece at a time, without going over anything twice. */
export class Follower {
  readonly reader: SessionReader
  private at = -1
  private rest = ''
  private busy: Promise<void> | null = null

  constructor(
    readonly path: string,
    folder: string,
    /** A long session opened late is read from near its end. */
    private tail = 2 * 1024 * 1024
  ) {
    this.reader = new SessionReader(folder)
  }

  /** Read whatever is new. Safe to call at any time, any number of times. */
  catchUp(): Promise<void> {
    this.busy ??= this.read()
      .catch(() => {})
      .finally(() => (this.busy = null))
    return this.busy
  }

  private async read(): Promise<void> {
    const f = await open(this.path, 'r')
    try {
      const { size } = await f.stat()
      let skipFirst = false
      if (this.at < 0) {
        this.at = Math.max(0, size - this.tail)
        skipFirst = this.at > 0
      }
      // The file was replaced by a shorter one. Carry on from its end.
      if (size < this.at) {
        this.at = size
        this.rest = ''
      }
      const buf = Buffer.alloc(256 * 1024)
      const decode = new TextDecoder()
      while (this.at < size) {
        const { bytesRead } = await f.read(buf, 0, Math.min(buf.length, size - this.at), this.at)
        if (!bytesRead) break
        this.at += bytesRead
        const lines = (this.rest + decode.decode(buf.subarray(0, bytesRead), { stream: true })).split('\n')
        this.rest = lines.pop()!
        if (skipFirst) lines.shift()
        skipFirst = false
        for (const l of lines) this.reader.feed(l)
      }
    } finally {
      await f.close()
    }
  }
}
