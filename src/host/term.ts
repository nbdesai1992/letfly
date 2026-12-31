import { basename } from 'node:path'
import { hostname } from 'node:os'
import * as pty from 'node-pty'
import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { isClaudeTitle, Sessions, type Agent, type ClaudeEvent, type News } from '../core/agent'
import { cut } from '../core/names'
import { fitNote } from '../core/note'
import type { Happening } from '../core/day'
import type { CommandRecord, CreateOptions, Resume, TermInfo, Touched } from '../core/protocol'
import { claudeLine, shellArg, shellPath } from '../core/paste'
import { parse133, parse633, parse7, type Mark } from '../core/shellmarks'
import { processCwd } from '../mac/cwd'
import { Feeder, type Feedable } from './feeder'
import { Follower } from './follow'

export const SCROLLBACK = 10_000
const HIGH = 1024 * 1024
const LOW = 256 * 1024
/** A redraw longer than this, in characters, is made again with less scrollback. */
const MAX_REDRAW = 12 * 1024 * 1024
/** After a program ends, wait this long with nothing more arriving, and never longer than the second number. As VS Code does. */
const LAST_WORDS = 250
const LAST_WORDS_MAX = 5000
/** Modes the serialize addon leaves out: mouse encodings, alternate scroll, cursor visibility. */
const EXTRA_MODES = [25, 1005, 1006, 1007, 1015, 1016]
const HERE = hostname()

/** Session names go into a command, so they are only ever this. */
const SESSION = /^[0-9a-f-]{36}$/i

export interface Colors {
  fg: string
  bg: string
  cursor: string
}

export interface TermEvents {
  data(t: HostTerm, bytes: Uint8Array): void
  info(t: HostTerm, patch: Partial<TermInfo>): void
  bell(t: HostTerm): void
  news(t: HostTerm, news: 'back' | 'ask'): void
  happened(t: HostTerm, event: Happening): void
  touched(t: HostTerm, file: Touched): void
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
  /** Set once our own shell setup has spoken. After that, unsigned marks are ignored. */
  private signed = false
  private waiters: (() => void)[] = []
  /** A window waiting for the screen to catch up. The program is held until it has. */
  private attaching: (() => void) | null = null
  private leftAt: ReturnType<Terminal['registerMarker']> | null = null
  private poll: NodeJS.Timeout
  private gone = false
  /** The person asked for it to close, so nobody is waiting for its last words. */
  private closing = false
  private saidAt = 0
  private launch: string | undefined
  private launching: NodeJS.Timeout | null = null
  private tracker = new Sessions()
  private followed = new Map<string, Follower>()
  private follow: Follower | null = null
  private noting: NodeJS.Timeout | null = null
  private closing_words: string | undefined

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
    const same = opts.carryOn
    if (same) this.launch = ['claude', ...(same.session && SESSION.test(same.session) ? ['--resume', same.session] : []), ...same.args.map((a) => (/^[\w./:@%+-][\w./:=@%+-]*$/.test(a) ? a : shellArg(a, basename(start.shell))))].join(' ')
    else this.launch = opts.claude === undefined ? opts.launch : claudeLine(opts.claude, basename(start.shell))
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
      ready: !start.marks,
      agent: null,
      rang: null,
      resume: opts.resume ?? null,
      env: opts.env?.bin ? { id: opts.env.id, label: opts.env.label, ...(opts.env.at ? { at: opts.env.at } : {}), ...(opts.env.inside ? { inside: true as const } : {}) } : null,
      settingsFile: opts.settingsFile ?? null
    }
    this.proc.onData((d) => this.take(d as unknown as Buffer))
    this.proc.onExit(({ exitCode }) => {
      this.gone = true
      clearInterval(this.poll)
      // Show the last words before saying goodbye. Some can arrive after the program has ended.
      const ended = Date.now()
      const leave = (): void => {
        const wait = Math.min(Math.max(ended, this.saidAt) + LAST_WORDS, ended + LAST_WORDS_MAX) - Date.now()
        if (this.closing || wait <= 0) this.drained(() => this.on.exit(this, exitCode))
        else setTimeout(leave, wait)
      }
      leave()
    })
    this.poll = setInterval(() => void this.look(), 1500)
    this.poll.unref()
  }

  // ---------------------------------------------------------------- output

  private take(chunk: Buffer): void {
    this.dirty = true
    this.saidAt = Date.now()
    if (this.watched) {
      this.unacked += chunk.length
      this.on.data(this, chunk)
    }
    this.queue.push(chunk)
    this.queued += chunk.length
    this.feeder.want(this)
    this.pressure()
  }

  get front(): boolean {
    return this.watched || this.attaching !== null
  }

  /** Slow the program down when we or the window cannot keep up, so memory stays flat. */
  private pressure(): void {
    if (this.gone) return
    const behind = Math.max(this.queued, this.unacked)
    if (!this.paused && (this.attaching || behind > HIGH)) {
      this.paused = true
      this.proc.pause()
    } else if (this.paused && !this.attaching && behind < LOW) {
      this.paused = false
      this.proc.resume()
    }
  }

  next(max: number): Uint8Array | null {
    const head = this.queue[0]
    if (!head) return null
    if (head.length > max) {
      this.queue[0] = head.subarray(max)
      return head.subarray(0, max)
    }
    // Programs often write in small pieces. Taking many at once is much quicker.
    let n = 0
    let size = 0
    while (n < this.queue.length && size + this.queue[n]!.length <= max) size += this.queue[n++]!.length
    return n === 1 ? this.queue.shift()! : Buffer.concat(this.queue.splice(0, n), size)
  }

  parse(bytes: Uint8Array, done: () => void): void {
    this.screen.write(bytes, () => {
      this.queued -= bytes.length
      this.settle()
      done()
    })
  }

  /** Runs what was waiting for the screen to be up to date. */
  private settle(): void {
    if (this.queued === 0) {
      const attach = this.attaching
      this.attaching = null
      attach?.()
      for (const w of this.waiters.splice(0)) w()
    }
    this.pressure()
  }

  private drained(then: () => void): void {
    if (this.queued === 0) then()
    else this.waiters.push(then)
  }

  /** Answers to programs' questions. A program that has left gets none. */
  private reply(data: string | Buffer): void {
    if (!this.gone) this.proc.write(data)
  }

  ack(bytes: number): void {
    this.unacked = Math.max(0, this.unacked - bytes)
    this.pressure()
  }

  // ---------------------------------------------------------------- what the output says

  private listen(): void {
    const p = this.screen.parser
    const unsigned = (m: Mark | null) => {
      if (!this.signed) this.mark(m)
      return true
    }
    p.registerOscHandler(133, (s) => unsigned(parse133(s)))
    p.registerOscHandler(7, (s) => unsigned(parse7(s, HERE)))
    p.registerOscHandler(633, (s) => {
      const m = parse633(s, this.nonce)
      if (m) this.signed = true
      this.mark(m)
      return true
    })
    // Colors are asked for by programs that choose a light or dark look.
    const color = (code: number, pick: (c: Colors) => string) =>
      p.registerOscHandler(code, (s) => {
        if (s !== '?') return false
        const hex = pick(this.colors()).replace('#', '')
        const rgb = [0, 2, 4].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')
        this.reply(`\x1b]${code};rgb:${rgb}\x1b\\`)
        return true
      })
    color(10, (c) => c.fg)
    color(11, (c) => c.bg)
    color(12, (c) => c.cursor)
    const track = (on: boolean) => (params: (number | number[])[]) => {
      for (const n of params) if (typeof n === 'number' && EXTRA_MODES.includes(n)) this.modes.set(n, on)
      return false
    }
    p.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      // The shell turns this on when it starts listening for keys.
      if (this.launching && params.includes(2004)) setImmediate(() => this.typeLaunch())
      return track(true)(params)
    })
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
    this.screen.onData((d) => this.reply(d))
    this.screen.onBinary((d) => this.reply(Buffer.from(d, 'binary')))
    this.screen.onTitleChange((title) => {
      this.set({ title })
      if (this.tracker.agent?.approx) this.report(this.tracker.guess(title, Date.now()))
    })
    this.screen.onBell(() => {
      this.on.bell(this)
      this.report(this.tracker.bell(Date.now()))
    })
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
      this.set({ running: text || this.info.running || 'running', resume: null })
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
      // Nothing runs behind a prompt, so a session that never said goodbye is over too.
      const cutOff = this.tracker.gone(Date.now())
      this.report(cutOff)
      this.set({ running: null, ready: true })
      // Not yet: until the shell listens for keys itself, the system keeps only the first 1,024 characters.
      if (this.launch !== undefined) this.launching ??= setTimeout(() => this.typeLaunch(), 500)
    }
  }

  private typeLaunch(): void {
    if (this.launching) clearTimeout(this.launching)
    this.launching = null
    const cmd = this.launch
    this.launch = undefined
    if (cmd === undefined) return
    // A first message given in the form is as good as typed.
    if (!cmd.startsWith('claude --resume ')) this.tracker.typed('\r', Date.now())
    this.reply(cmd + '\r')
  }

  // ---------------------------------------------------------------- what Claude is doing

  /** One event from Claude Code, through its own hooks. */
  event(e: ClaudeEvent): void {
    const news = this.tracker.event(e, Date.now())
    this.followFile()
    const name = e.hook_event_name
    if (name === 'PostToolUse') this.touch(e)
    // The words of the session before are not this one's.
    if (name === 'SessionStart' && e.source !== 'compact') this.closing_words = undefined
    this.closing_words = name === 'Stop' && typeof e.last_assistant_message === 'string' ? e.last_assistant_message : name === 'UserPromptSubmit' ? undefined : this.closing_words
    this.note()
    this.report(news)
    // Its file can lag behind its events, so look now and again shortly.
    this.noteSoon(name === 'PostToolUse' ? 1500 : 60)
    if (name === 'Stop' || name === 'UserPromptSubmit') setTimeout(() => this.noteSoon(0), 1200).unref()
  }

  /** An agent changed a file. Folders without git have no other way to show that. */
  private touch(e: ClaudeEvent): void {
    if (!['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(String(e.tool_name))) return
    const input = (e.tool_input ?? {}) as Record<string, unknown>
    const path = input.file_path ?? input.notebook_path
    const result = (e.tool_response ?? {}) as Record<string, unknown>
    if (typeof path === 'string' && path.startsWith('/')) this.on.touched(this, { path, made: result.type === 'create' })
  }

  /** Read the file of whichever session is on show. */
  private followFile(): void {
    const file = this.tracker.agent?.file
    if (!file) {
      this.follow = null
      return
    }
    if (this.follow?.path === file) return
    this.follow = this.followed.get(file) ?? new Follower(file, this.info.cwd)
    this.followed.delete(file)
    this.followed.set(file, this.follow)
    if (this.followed.size > 4) this.followed.delete(this.followed.keys().next().value!)
  }

  markAs(as: 'seen' | 'unread' | 'done'): void {
    const now = Date.now()
    if (as === 'seen' ? this.tracker.seen(now) : as === 'unread' ? this.tracker.unread(now) : as === 'done' && this.tracker.done(now)) this.report(null)
  }

  /** Types the command that picks an old session up again. Only at an empty prompt, and only on request. */
  resume(): void {
    const r = this.info.resume
    if (!r || this.info.running || !SESSION.test(r.session)) return
    this.set({ resume: null })
    // Anything half typed is taken away first, or it would become part of the command.
    const there = r.cwd && r.cwd !== this.info.cwd ? `cd ${shellPath(r.cwd)} && ` : ''
    this.reply(`\x05\x15${there}claude --resume ${r.session}\r`)
  }

  private report(news: News): void {
    this.followFile()
    const was = this.info?.agent ?? null
    this.set({ agent: this.tracker.agent, rang: this.tracker.rang })
    this.tellRecord(was, this.tracker.agent)
    if (news) this.on.news(this, news)
  }

  /** Every change of state is one line in the record. */
  tellRecord(was: Agent | null, now: Agent | null): void {
    if (was && !now) return void (was.st === 'ready' || this.on.happened(this, 'done'))
    if (!now || (was?.st === now.st && was.askedAt === now.askedAt && was.session === now.session)) return
    if (now.st === 'work') {
      if (now.askedAt !== null && now.askedAt !== was?.askedAt) this.on.happened(this, 'asked')
      else if (was?.st !== 'work') this.on.happened(this, 'answered')
    } else if (was?.st === now.st) return
    else if (now.st === 'back') this.on.happened(this, 'finished')
    else if (now.st === 'ask') this.on.happened(this, 'needs_you')
    else if (now.st === 'read') this.on.happened(this, 'read')
    else if (now.st === 'done' || (now.st === 'ready' && was && was.st !== 'ready')) this.on.happened(this, 'done')
  }

  private noteSoon(ms: number): void {
    if (this.noting || !this.follow) return
    this.noting = setTimeout(() => {
      this.noting = null
      const f = this.follow
      void f?.catchUp().then(() => {
        if (this.gone || f !== this.follow) return
        this.note()
        this.report(null)
      })
    }, ms)
    this.noting.unref()
  }

  private note(): void {
    const a = this.tracker.agent
    if (!a || !this.follow) return
    const r = this.follow.reader
    const raw = r.note(a.st, a.why, this.closing_words)
    // A new request reaches us before it reaches the file.
    if (a.st === 'work' && a.asked && cut(raw.next[0] ?? '', 30) !== cut(a.asked, 30)) raw.next = [a.asked, ...raw.next.slice(1)]
    const note = a.asked || raw.done.length ? fitNote(raw) : null
    const title = r.name() ?? a.title
    if (JSON.stringify(note) !== JSON.stringify(a.note) || title !== a.title) this.tracker.tell({ note, title: title && cut(title, 40) })
  }

  /** What is worth knowing after the Mac restarts. */
  memo(): { cwd: string; agent: Resume | null } {
    const a = this.tracker.agent
    // A session nobody asked anything in has nothing to go back to.
    // It is picked up again in the folder it was started in.
    return { cwd: a?.cwd ?? this.info.cwd, agent: a && (a.asked || a.old) && !a.approx ? { session: a.session, title: a.title, ...(a.cwd ? { cwd: a.cwd } : {}) } : this.info.resume }
  }

  /** For shells that do not report: see what is in front, and where the shell is. */
  private async look(): Promise<void> {
    if (this.gone) return
    const late = this.tracker.tick(Date.now(), /^[✳✻✶✢]/.test(this.info.title))
    if (late) {
      this.note()
      this.report(late)
    }
    if (!this.sawMarks) {
      const front = this.proc.process
      this.set({ running: front && basename(front) !== this.info.shell && !front.startsWith('-') ? basename(front) : null })
    }
    // Claude is in front and shows its title, but has told us nothing for a while. Its events are blocked.
    const busy = this.commands.at(-1)
    if (!this.tracker.agent && busy && busy.ms === null && Date.now() - busy.at > 8000 && isClaudeTitle(this.info.title)) this.report(this.tracker.guess(this.info.title, Date.now()))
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
    // Claude changes its title every second. Nobody outside needs to hear that.
    delete changed.title
    if (any && Object.keys(changed).length) this.on.info(this, changed)
  }

  // ---------------------------------------------------------------- what a window asks

  /** Everything needed to redraw this terminal exactly, then keep it up to date. */
  attach(then: (snap: { cols: number; rows: number; data: string; left: number | null }) => void): void {
    this.watched = false
    this.unacked = 0
    this.attaching = () => {
      this.watched = true
      const b = this.screen.buffer.normal
      const left = this.leftAt && !this.leftAt.isDisposed && this.leftAt.line >= 0 ? b.baseY + b.cursorY - this.leftAt.line : null
      then({ cols: this.screen.cols, rows: this.screen.rows, data: this.snapshot(), left })
    }
    this.settle()
  }

  /** Remember this line. What comes after it is new. */
  left(): void {
    if (this.screen.buffer.active.type !== 'normal') return
    this.leftAt?.dispose()
    this.leftAt = this.screen.registerMarker(0) ?? null
  }

  detach(): void {
    this.attaching = null
    this.watched = false
    this.unacked = 0
    this.pressure()
  }

  private snapshot(): string {
    let s = ''
    for (let lines = SCROLLBACK; ; lines = Math.floor(lines / 2)) {
      s = this.serializer.serialize({ scrollback: lines })
      if (s.length <= MAX_REDRAW || lines === 0) break
    }
    for (const [n, on] of this.modes) s += `\x1b[?${n}${on ? 'h' : 'l'}`
    if (this.cursorStyle) s += `\x1b[${this.cursorStyle} q`
    return s
  }

  /** The words only, for after a reboot. A new shell must not wake up in vim's state. */
  words(lines: number): string {
    const s = this.serializer.serialize({ scrollback: lines, excludeModes: true, excludeAltBuffer: true })
    return s.length <= MAX_REDRAW ? s : this.serializer.serialize({ scrollback: 0, excludeModes: true, excludeAltBuffer: true })
  }

  write(data: string, raw = false): void {
    if (typeof data !== 'string') return
    this.reply(raw ? Buffer.from(data, 'latin1') : data)
    if (this.tracker.typed(data, Date.now())) this.report(null)
  }

  resize(cols: number, rows: number): void {
    if (this.gone || !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || (cols === this.info.cols && rows === this.info.rows)) return
    // This fails if the program ended a moment ago and we have not heard yet.
    this.proc.resize(cols, rows)
    this.screen.resize(cols, rows)
    this.info.cols = cols
    this.info.rows = rows
  }

  clear(): void {
    this.screen.clear()
    this.dirty = true
  }

  kill(): void {
    this.closing = true
    if (this.gone) return
    this.proc.kill('SIGHUP')
    // A program that ignores a hangup does not get to stay.
    setTimeout(() => {
      if (!this.gone) this.proc.kill('SIGKILL')
    }, 1500).unref()
  }

  dispose(): void {
    clearInterval(this.poll)
    if (this.launching) clearTimeout(this.launching)
    if (this.noting) clearTimeout(this.noting)
    this.feeder.drop(this)
    this.screen.dispose()
  }
}
