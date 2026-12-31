import { connect, type Socket } from 'node:net'
import { PROTOCOL, FrameReader, frameJson, type CommandRecord, type CreateOptions, type FromHost, type TermInfo, type ToHost } from '../core/protocol'
import type { HostRecord } from './server'

type Wait = { ok: (m: FromHost) => void; no: (e: Error) => void }

/**
 * Close a connection for good. Stop reading first: when output arrives in the same
 * moment a socket is destroyed, Node throws an error that nothing can catch.
 */
export function hangUp(sock: Socket): void {
  sock.pause()
  sock.destroy()
}

/** The host is there, and says nothing. Any other failure means it is gone. */
export class Unanswered extends Error {}

/** The app's side of the connection to one host. */
export class HostClient {
  terms = new Map<string, TermInfo>()
  onMessage: (m: FromHost) => void = () => {}
  onData: (id: string, bytes: Uint8Array) => void = () => {}
  onClose: () => void = () => {}
  /** Anything at all arrived. */
  onHeard: () => void = () => {}
  beats = false
  private rq = 0
  private waits = new Map<number, Wait>()

  private constructor(
    readonly record: HostRecord,
    private sock: Socket
  ) {}

  static open(record: HostRecord, timeout = 8000): Promise<HostClient> {
    return new Promise((resolve, reject) => {
      const sock = connect(record.socketPath)
      const c = new HostClient(record, sock)
      const reader = new FrameReader<FromHost>()
      let ready = false
      const timer = setTimeout(() => {
        hangUp(sock)
        reject(new Unanswered('the terminal host did not answer'))
      }, timeout)
      sock.setNoDelay(true)
      sock.on('connect', () => c.send({ t: 'hello', v: PROTOCOL, token: record.token }))
      sock.on('error', (e) => {
        clearTimeout(timer)
        if (!ready) reject(e)
      })
      sock.on('close', () => {
        clearTimeout(timer)
        for (const w of c.waits.values()) w.no(new Error('the terminal host went away'))
        c.waits.clear()
        if (ready) c.onClose()
        else reject(new Error('the terminal host refused'))
      })
      sock.on('data', (chunk) => {
        let frames
        try {
          frames = reader.push(chunk)
        } catch {
          // We lost our place in the stream. Start a new connection.
          hangUp(sock)
          return
        }
        c.onHeard()
        for (const f of frames) {
          if (f.kind === 'data') {
            c.onData(f.id, f.bytes)
            continue
          }
          const m = f.msg
          if (m.t === 'hello') {
            ready = true
            c.beats = m.beats === true
            clearTimeout(timer)
            // A host from an older version leaves out what it does not know.
            for (const t of m.terms) c.terms.set(t.id, { ...t, last: t.last ?? null, agent: t.agent ?? null, rang: t.rang ?? null, resume: t.resume ?? null, env: t.env ?? null, settingsFile: t.settingsFile ?? null })
            if (m.touched?.length) setImmediate(() => c.onMessage({ t: 'touched', files: m.touched! }))
            resolve(c)
            continue
          }
          c.note(m)
          if ('re' in m) {
            const w = c.waits.get(m.re)
            c.waits.delete(m.re)
            if (m.t === 'failed') w?.no(new Error(m.error))
            else w?.ok(m)
          }
          c.onMessage(m)
        }
      })
    })
  }

  private note(m: FromHost): void {
    if (m.t === 'created') this.terms.set(m.info.id, m.info)
    else if (m.t === 'exit') this.terms.delete(m.id)
    else if (m.t === 'info') {
      const t = this.terms.get(m.id)
      if (t) Object.assign(t, m.patch)
    }
  }

  send(m: ToHost): void {
    if (!this.sock.destroyed) this.sock.write(frameJson(m))
  }

  private ask(make: (rq: number) => ToHost): Promise<FromHost> {
    const rq = ++this.rq
    return new Promise((ok, no) => {
      this.waits.set(rq, { ok, no })
      this.send(make(rq))
    })
  }

  async create(opts: CreateOptions): Promise<TermInfo> {
    const m = await this.ask((rq) => ({ t: 'create', rq, opts }))
    if (m.t !== 'created') throw new Error('unexpected answer')
    return m.info
  }

  async commands(id: string): Promise<CommandRecord[]> {
    const m = await this.ask((rq) => ({ t: 'commands', rq, id }))
    return m.t === 'commands' ? m.list : []
  }

  async words(id: string): Promise<string> {
    // A host from an older version does not know the question, and will not answer.
    const m = await Promise.race([this.ask((rq) => ({ t: 'words', rq, id })), new Promise<null>((ok) => setTimeout(() => ok(null), 3000))])
    return m?.t === 'words' ? m.text : ''
  }

  close(): void {
    hangUp(this.sock)
  }
}
