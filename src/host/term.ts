import { basename } from 'node:path'
import { hostname } from 'node:os'
import * as pty from 'node-pty'
import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import type { CommandRecord, CreateOptions, TermInfo } from '../core/protocol'
import { parse133, parse633, parse7, type Mark } from '../core/shellmarks'
import { processCwd } from '../mac/cwd'
import { Feeder, type Feedable } from './feeder'

export const SCROLLBACK = 10_000
const HIGH = 1024 * 1024
const LOW = 256 * 1024
/** Modes the serialize addon leaves out: mouse encodings, alternate scroll, cursor visibility. */
const EXTRA_MODES = [25, 1005, 1006, 1007, 1015, 1016]
const HERE = hostname()

export interface Colors {
  fg: string
  bg: string
  cursor: string
}

export interface TermEvents {
  data(t: HostTerm, bytes: Uint8Array): void
  info(t: HostTerm, patch: Partial<TermInfo>): void
  bell(t: HostTerm): void
  exit(t: HostTerm, code: number): void
}

export class HostTerm implements Feedable {
  readonly info: TermInfo
  readonly nonce: string
  /** Proves an event came from a program running in this terminal. */
  readonly key: string
  readonly commands: CommandRecord[] = []
  /** Bytes sent to a window that it has not finished drawing. */
  unacked = 0
  watched = false
  dirty = false

  private screen: Terminal
  private serializer = new SerializeAddon()
  private proc: pty.IPty
  private queue: Buffer[] = []
  private queued = 0
  private paused = false
  private modes = new Map<number, boolean>()
  private cursorStyle = 0
  private pendingText: string | null = null
  private sawFolder = false
  private sawMarks = false
  private waiters: (() => void)[] = []
  private poll: NodeJS.Timeout
  private gone = false
  private launch: string | undefined

  constructor(
    opts: CreateOptions,
    start: { shell: string; args: string[]; env: Record<string, string>; nonce: string; key: string; marks: boolean },
    private feeder: Feeder,
    private on: TermEvents,
    private colors: () => Colors
  ) {
    const { cols, rows } = opts
    this.nonce = start.nonce
    this.key = start.key
    this.launch = opts.launch
    this.screen = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true })
    this.screen.loadAddon(this.serializer as never)
    // Both sides must agree on how wide an emoji is, or lines drift apart.
    this.screen.loadAddon(new Unicode11Addon() as never)
    this.screen.unicode.activeVersion = '11'
    this.listen()
    if (opts.restore) this.screen.write(opts.restore)

    this.proc = pty.spawn(start.shell, start.args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: opts.cwd,
      env: start.env,
      encoding: null
    })
    this.info = {
      id: opts.id,
      pid: this.proc.pid,
      shell: basename(start.shell),
      cwd: opts.cwd,
      title: '',
      running: null,
      last: null,
      lastCode: null,
      cols,
      rows,
      createdAt: Date.now(),
      alt: false,
      ready: !start.marks
    }
    this.proc.onData((d) => this.take(d as unknown as Buffer))
    this.proc.onExit(({ exitCode }) => {
      this.gone = true
      clearInterval(this.poll)
      // Show the last words before saying goodbye.
      this.drained(() => this.on.exit(this, exitCode))
    })
    this.poll = setInterval(() => void this.look(), 1500)
    this.poll.unref()
  }

  // ---------------------------------------------------------------- output

  private take(chunk: Buffer): void {
    this.dirty = true
    if (this.watched) {
      this.unacked += chunk.length
      this.on.data(this, chunk)
    }
    this.queue.push(chunk)
    this.queued += chunk.length
    this.feeder.want(this)
    this.pressure()
  }

  /** Slow the program down when we or the window cannot keep up, so memory stays flat. */
  private pressure(): void {
    if (this.gone) return
    const behind = Math.max(this.queued, this.unacked)
    if (!this.paused && behind > HIGH) {
      this.paused = true
      this.proc.pause()
    } else if (this.paused && behind < LOW) {
      this.paused = false
      this.proc.resume()
    }
  }

  next(max: number): Uint8Array | null {
    const head = this.queue[0]
    if (!head) return null
    if (head.length <= max) {
      this.queue.shift()
      return head
    }
    this.queue[0] = head.subarray(max)
    return head.subarray(0, max)
  }

  parse(bytes: Uint8Array, done: () => void): void {
    this.screen.write(bytes, () => {
      this.queued -= bytes.length
      this.pressure()
      if (this.queued === 0) for (const w of this.waiters.splice(0)) w()
      done()
    })
  }

  private drained(then: () => void): void {
    if (this.queued === 0) then()
    else this.waiters.push(then)
  }

  ack(bytes: number): void {
    this.unacked = Math.max(0, this.unacked - bytes)
    this.pressure()
  }

  // ---------------------------------------------------------------- what the output says

  private listen(): void {
    const p = this.screen.parser
    p.registerOscHandler(133, (s) => (this.mark(parse133(s)), true))
    p.registerOscHandler(633, (s) => (this.mark(parse633(s, this.nonce)), true))
    p.registerOscHandler(7, (s) => (this.mark(parse7(s, HERE)), true))
    // Colors are asked for by programs that choose a light or dark look.
    const color = (code: number, pick: (c: Colors) => string) =>
      p.registerOscHandler(code, (s) => {
        if (s !== '?') return false
        const hex = pick(this.colors()).replace('#', '')
        const rgb = [0, 2, 4].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')
        this.proc.write(`\x1b]${code};rgb:${rgb}\x1b\\`)
        return true
      })
    color(10, (c) => c.fg)
    color(11, (c) => c.bg)
    color(12, (c) => c.cursor)
    const track = (on: boolean) => (params: (number | number[])[]) => {
      for (const n of params) if (typeof n === 'number' && EXTRA_MODES.includes(n)) this.modes.set(n, on)
      return false
    }
    p.registerCsiHandler({ prefix: '?', final: 'h' }, track(true))
    p.registerCsiHandler({ prefix: '?', final: 'l' }, track(false))
    p.registerCsiHandler({ intermediates: ' ', final: 'q' }, (params) => {
      this.cursorStyle = Number(params[0] ?? 0)
      return false
    })
    p.registerEscHandler({ final: 'c' }, () => {
      this.modes.clear()
      this.cursorStyle = 0
      return false
    })
    // Answers to programs' questions come from here and only here. The window stays quiet.
    this.screen.onData((d) => this.proc.write(d))
    this.screen.onBinary((d) => this.proc.write(Buffer.from(d, 'binary')))
    this.screen.onTitleChange((title) => this.set({ title }))
    this.screen.onBell(() => this.on.bell(this))
    this.screen.buffer.onBufferChange((b) => this.set({ alt: b.type === 'alternate' }))
  }

  private mark(m: Mark | null): void {
    if (!m) return
    if (m.kind === 'cwd') {
      this.sawFolder = true
      this.set({ cwd: m.path })
    } else if (m.kind === 'command') {
      this.sawMarks = true
      this.pendingText = m.text
    } else if (m.kind === 'started') {
      const text = this.pendingText ?? ''
      this.pendingText = null
      const open = this.commands.at(-1)
      if (open && open.ms === null) {
        // fish 4, and some people's own setup, announce commands too. It is the same command.
        if (text) open.text = text
      } else {
        this.commands.push({ at: Date.now(), text, code: null, ms: null })
        if (this.commands.length > 200) this.commands.shift()
      }
      this.set({ running: text || this.info.running || 'running' })
    } else if (m.kind === 'finished') {
      const last = this.commands.at(-1)
      if (last && last.ms === null) {
        last.code = m.code
        last.ms = Date.now() - last.at
      }
      this.set({ running: null, last: this.info.running ?? this.info.last, lastCode: m.code })
    } else if (m.kind === 'prompt') {
      this.sawMarks = true
      // A new prompt means whatever ran is over, even if nobody said so.
      const open = this.commands.at(-1)
      if (open && open.ms === null) open.ms = Date.now() - open.at
      this.set({ running: null, ready: true })
      if (this.launch !== undefined) {
        const cmd = this.launch
        this.launch = undefined
        this.proc.write(cmd + '\r')
      }
    }
  }

  /** For shells that do not report: see what is in front, and where the shell is. */
  private async look(): Promise<void> {
    if (this.gone) return
    if (!this.sawMarks) {
      const front = this.proc.process
      this.set({ running: front && basename(front) !== this.info.shell && !front.startsWith('-') ? basename(front) : null })
    }
    if (!this.sawFolder && this.dirty) {
      const cwd = await processCwd(this.proc.pid)
      if (cwd && !this.sawFolder) this.set({ cwd })
    }
  }

  private set(patch: Partial<TermInfo>): void {
    if (!this.info) return
    const changed: Partial<TermInfo> = {}
    let any = false
    for (const k of Object.keys(patch) as (keyof TermInfo)[]) {
      if (this.info[k] !== patch[k]) {
        ;(this.info as unknown as Record<string, unknown>)[k] = patch[k]
        ;(changed as Record<string, unknown>)[k] = patch[k]
        any = true
      }
    }
    if (any) this.on.info(this, changed)
  }

  // ---------------------------------------------------------------- what a window asks

  /** Everything needed to redraw this terminal exactly, then keep it up to date. */
  attach(then: (snap: { cols: number; rows: number; data: string }) => void): void {
    if (!this.gone) this.proc.pause()
    this.watched = false
    this.unacked = 0
    this.feeder.want(this)
    this.drained(() => {
      const snap = { cols: this.screen.cols, rows: this.screen.rows, data: this.snapshot(SCROLLBACK) }
      this.watched = true
      then(snap)
      this.paused = false
      if (!this.gone) this.proc.resume()
    })
  }

  detach(): void {
    this.watched = false
    this.unacked = 0
    this.pressure()
  }

  snapshot(scrollback: number): string {
    let s = this.serializer.serialize({ scrollback })
    for (const [n, on] of this.modes) s += `\x1b[?${n}${on ? 'h' : 'l'}`
    if (this.cursorStyle) s += `\x1b[${this.cursorStyle} q`
    return s
  }

  write(data: string): void {
    if (!this.gone) this.proc.write(data)
  }

  resize(cols: number, rows: number): void {
    if (this.gone || cols < 2 || rows < 1 || (cols === this.info.cols && rows === this.info.rows)) return
    this.screen.resize(cols, rows)
    this.proc.resize(cols, rows)
    this.info.cols = cols
    this.info.rows = rows
  }

  clear(): void {
    this.screen.clear()
    this.dirty = true
  }

  kill(): void {
    if (this.gone) return
    this.proc.kill('SIGHUP')
    // A program that ignores a hangup does not get to stay.
    setTimeout(() => {
      if (!this.gone) this.proc.kill('SIGKILL')
    }, 1500).unref()
  }

  dispose(): void {
    clearInterval(this.poll)
    this.feeder.drop(this)
    this.screen.dispose()
  }
}
