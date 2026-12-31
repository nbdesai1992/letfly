import { createServer, type Server, type Socket } from 'node:net'
import { createServer as createHttp, type Server as HttpServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { PROTOCOL, FrameReader, frameData, frameJson, type CreateOptions, type FromHost, type ToHost, type Touched } from '../core/protocol'
import { BEAT } from '../core/steady'
import { safeVars } from '../core/workspace'
import { hangUp } from './client'
import { Feeder } from './feeder'
import { Recorder } from './record'
import { HostTerm, SCROLLBACK, type Colors } from './term'
import { baseEnv, loginShell, shellStart } from './env'

export interface HostConfig {
  /** The app's own folder. */
  dataDir: string
  /** Name of this host, used for its files. */
  hostId: string
  version: string
  identity: string
  socketPath: string
  /** Folder with our shell setup files. */
  shellDir: string
  /** Folder put first on the path inside our terminals. */
  binDir: string
  /** Folder with the settings Claude Code is given for a session in our terminals. */
  claudeDir: string
  /** Tests can ask to see events as they arrive. */
  raw?: boolean
}

/** What a host leaves on disk so the app can find it again. */
export interface HostRecord {
  hostId: string
  pid: number
  socketPath: string
  token: string
  version: string
  protocol: number
  identity: string
  startedAt: number
  /** The terminals it holds, so we know what to wait for if it does not answer. */
  ids?: string[]
}

/** Old text kept for the day after a reboot. Enough to remind, not a full log. */
const SAVED_LINES = 2000
const SAVE_EVERY = 15_000

/** Write to a side file, then rename, so a reader never sees half a file. */
export function writeWhole(path: string, data: string): void {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, data, { mode: 0o600 })
  renameSync(tmp, path)
}

interface Client {
  sock: Socket
  ok: boolean
  watching: Set<string>
}

export class HostServer {
  private terms = new Map<string, HostTerm>()
  private clients = new Set<Client>()
  private feeder = new Feeder()
  private token = randomBytes(32).toString('hex')
  private colors: Colors = { fg: '#dcd9d1', bg: '#161614', cursor: '#e6e2d8' }
  private server: Server
  private events: HttpServer
  private eventsPath: string
  private retiring = false
  private idleTimer: NodeJS.Timeout | null = null
  private saver: NodeJS.Timeout
  private heart: NodeJS.Timeout
  private record: HostRecord | null = null
  private diary: Recorder
  /** Files agents wrote that nobody has opened yet. */
  private touched = new Map<string, Touched>()
  private checkedLock = 0
  private recordPath: string
  private savedDir: string

  constructor(private cfg: HostConfig) {
    mkdirSync(join(cfg.dataDir, 'run'), { recursive: true, mode: 0o700 })
    this.savedDir = join(cfg.dataDir, 'screens')
    mkdirSync(this.savedDir, { recursive: true, mode: 0o700 })
    this.recordPath = join(cfg.dataDir, 'run', `${cfg.hostId}.json`)
    this.server = createServer((s) => this.connect(s))
    this.eventsPath = cfg.socketPath.replace(/\.sock$/, '.ev')
    this.events = createHttp((req, res) => this.hear(req, res))
    this.saver = setInterval(() => this.saveScreens(), SAVE_EVERY)
    this.saver.unref()
    this.diary = new Recorder(cfg.dataDir, process.env.HOME || homedir())
    this.heart = setInterval(() => {
      this.tell({ t: 'beat' })
      this.diary.beat()
      // The app tells us about the lock screen while it is open. Otherwise look now and then, if it matters.
      if (this.clients.size || Date.now() - this.checkedLock < 60_000 || ![...this.terms.values()].some((t) => t.info.agent)) return
      this.checkedLock = Date.now()
      this.diary.checkLock()
    }, BEAT)
    this.heart.unref()
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (existsSync(this.cfg.socketPath)) rmSync(this.cfg.socketPath)
      this.server.once('error', reject)
      rmSync(this.eventsPath, { force: true })
      const old = process.umask(0o177)
      this.events.listen(this.eventsPath)
      this.server.listen(this.cfg.socketPath, () => {
        process.umask(old)
        chmodSync(this.cfg.socketPath, 0o600)
        this.record = {
          hostId: this.cfg.hostId,
          pid: process.pid,
          socketPath: this.cfg.socketPath,
          token: this.token,
          version: this.cfg.version,
          protocol: PROTOCOL,
          identity: this.cfg.identity,
          startedAt: Date.now()
        }
        this.writeRecord()
        this.maybeLeave()
        resolve()
      })
    })
  }

  private writeRecord(): void {
    if (this.record) writeWhole(this.recordPath, JSON.stringify({ ...this.record, ids: [...this.terms.keys()] }))
  }

  // ---------------------------------------------------------------- what Claude Code tells us

  private hear(req: IncomingMessage, res: ServerResponse): void {
    const term = this.terms.get((req.url ?? '').slice(1))
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (d: Buffer) => {
      size += d.length
      // Tool results can be large. We only need the outline, and never the whole thing.
      if (size <= 8 * 1024 * 1024) parts.push(d)
    })
    req.on('error', () => {})
    req.on('end', () => {
      res.statusCode = 204
      res.end()
      if (!term || req.headers['x-letfly-key'] !== term.key) return
      try {
        const event = JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, unknown>
        if (this.cfg.raw) this.tell({ t: 'agent', id: term.info.id, event })
        term.event(event)
      } catch {}
    })
  }

  // ---------------------------------------------------------------- clients

  private connect(sock: Socket): void {
    const c: Client = { sock, ok: false, watching: new Set() }
    const reader = new FrameReader<ToHost>()
    this.clients.add(c)
    this.maybeLeave()
    const kick = setTimeout(() => !c.ok && hangUp(sock), 5000)
    sock.setNoDelay(true)
    sock.on('data', (chunk) => {
      let frames
      try {
        frames = reader.push(chunk)
      } catch {
        // We have lost our place in the stream. Nothing after this can be trusted.
        hangUp(sock)
        return
      }
      for (const f of frames) {
        if (f.kind !== 'json') continue
        try {
          this.handle(c, f.msg)
        } catch (e) {
          // Trouble with one terminal must never disconnect the rest.
          console.error(`${f.msg?.t} failed: ${e instanceof Error ? e.message : 'unknown'}`)
        }
      }
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      clearTimeout(kick)
      this.clients.delete(c)
      for (const id of c.watching) this.terms.get(id)?.detach()
      this.saveScreens()
      this.maybeLeave()
    })
  }

  private send(c: Client, m: FromHost): void {
    if (!c.sock.destroyed) c.sock.write(frameJson(m))
  }

  private tell(m: FromHost): void {
    for (const c of this.clients) if (c.ok) this.send(c, m)
  }

  private handle(c: Client, m: ToHost): void {
    if (!c.ok) {
      const given = Buffer.from(String((m as { token?: string }).token ?? ''))
      const want = Buffer.from(this.token)
      if (m.t !== 'hello' || given.length !== want.length || !timingSafeEqual(given, want)) {
        this.send(c, { t: 'refused', reason: 'wrong token' })
        c.sock.end()
        return
      }
      c.ok = true
      this.send(c, { t: 'hello', v: PROTOCOL, version: this.cfg.version, terms: [...this.terms.values()].map((t) => t.info), beats: true, touched: [...this.touched.values()] })
      return
    }
    const term = 'id' in m ? this.terms.get(m.id) : undefined
    switch (m.t) {
      case 'create':
        try {
          this.send(c, { t: 'created', re: m.rq, info: this.create(m.opts).info })
        } catch (e) {
          this.send(c, { t: 'failed', re: m.rq, error: e instanceof Error ? e.message : String(e) })
        }
        break
      case 'attach':
        // Noted at once, so a window that closes before the picture is ready is still let go.
        if (term) c.watching.add(m.id)
        term?.attach((snap) => this.send(c, { t: 'snapshot', id: m.id, n: m.n, ...snap }))
        break
      case 'detach':
        c.watching.delete(m.id)
        term?.detach()
        break
      case 'write':
        term?.write(m.data, m.raw)
        break
      case 'resize':
        term?.resize(m.cols, m.rows)
        break
      case 'ack':
        term?.ack(m.bytes)
        break
      case 'close':
        term?.kill()
        break
      case 'clear':
        term?.clear()
        break
      case 'left':
        term?.left()
        break
      case 'mark':
        term?.markAs(m.as)
        break
      case 'resume':
        term?.resume()
        break
      case 'theme':
        this.colors = { fg: m.fg, bg: m.bg, cursor: m.cursor }
        break
      case 'commands':
        this.send(c, { t: 'commands', re: m.rq, list: term?.commands ?? [] })
        break
      case 'words':
        this.send(c, { t: 'words', re: m.rq, text: term?.words(SCROLLBACK) ?? '' })
        break
      case 'about':
        // Whatever is going on ends here in the record, or begins, so nothing is left open.
        if (this.diary.writing && !m.record) for (const t of this.terms.values()) if (t.info.agent && t.info.agent.st !== 'ready') this.diary.write('done', t.info)
        if (!this.diary.writing && m.record) {
          this.diary.about(m.roots, true)
          for (const t of this.terms.values()) t.tellRecord(null, t.info.agent)
        } else this.diary.about(m.roots, m.record)
        break
      case 'note':
        if (term) this.diary.write(m.event, { id: m.id, cwd: term.info.cwd })
        break
      case 'locked':
        this.diary.lock(m.on)
        break
      case 'looked':
        this.touched.delete(m.path)
        break
      case 'retire':
        this.retiring = true
        this.maybeLeave()
        break
    }
  }

  // ---------------------------------------------------------------- terminals

  private create(opts: CreateOptions): HostTerm {
    if (this.terms.has(opts.id)) throw new Error('that terminal already exists')
    const shell = opts.shell && existsSync(opts.shell) ? opts.shell : loginShell(process.env)
    const cwd = existsSync(opts.cwd) ? opts.cwd : homedir()
    const nonce = randomBytes(12).toString('hex')
    const key = randomBytes(12).toString('hex')
    const s = shellStart(shell, this.cfg.shellDir, nonce, this.cfg.binDir, process.env)
    const picked: Record<string, string> = opts.env?.bin ? { LETFLY_ENV: opts.env.bin, LETFLY_ENV_SET: Object.entries(opts.env.set).map(([k, v]) => `${k}=${v}`).join('\n') } : {}
    const env = { ...baseEnv(process.env, this.cfg.version), ...safeVars(opts.vars ?? {}).vars, ...picked, SHELL: shell, LETFLY_TERM: opts.id, LETFLY_EVENTS: this.eventsPath, LETFLY_KEY: key, LETFLY_CLAUDE: this.cfg.claudeDir, ...s.env }
    const t = new HostTerm({ ...opts, cwd }, { shell, args: s.args, env, nonce, key, marks: s.marks }, this.feeder, {
      data: (x, bytes) => {
        const f = frameData(x.info.id, bytes)
        for (const c of this.clients) if (c.watching.has(x.info.id)) c.sock.write(f)
      },
      info: (x, patch) => this.tell({ t: 'info', id: x.info.id, patch }),
      bell: (x) => this.tell({ t: 'bell', id: x.info.id }),
      news: (x, news) => this.tell({ t: 'news', id: x.info.id, news }),
      happened: (x, event) => this.diary.write(event, x.info),
      touched: (_x, file) => {
        // The newest last, and never more than a few hundred.
        const made = file.made || !!this.touched.get(file.path)?.made
        this.touched.delete(file.path)
        this.touched.set(file.path, { path: file.path, made })
        if (this.touched.size > 500) this.touched.delete(this.touched.keys().next().value!)
        this.tell({ t: 'touched', files: [{ path: file.path, made }] })
      },
      exit: (x, code) => {
        this.terms.delete(x.info.id)
        this.writeRecord()
        for (const c of this.clients) c.watching.delete(x.info.id)
        if (this.saved.delete(x.info.id)) for (const kind of ['txt', 'json']) rmSync(join(this.savedDir, `${x.info.id}.${kind}`), { force: true })
        this.memos.delete(x.info.id)
        if (x.info.agent && x.info.agent.st !== 'ready') this.diary.write('closed', x.info)
        this.tell({ t: 'exit', id: x.info.id, code })
        x.dispose()
        this.maybeLeave()
      }
    }, () => this.colors)
    this.terms.set(opts.id, t)
    this.diary.write('started', t.info, opts.from)
    this.writeRecord()
    this.maybeLeave()
    return t
  }

  private memos = new Map<string, string>()
  /** Terminals whose saved text this host wrote. Another host may hold one of the same name. */
  private saved = new Set<string>()

  private saveScreens(): void {
    for (const [id, t] of this.terms) {
      const memo = JSON.stringify(t.memo())
      if (memo !== this.memos.get(id)) {
        this.memos.set(id, memo)
        this.saved.add(id)
        try {
          writeWhole(join(this.savedDir, `${id}.json`), memo)
        } catch {}
      }
      if (!t.dirty) continue
      t.dirty = false
      this.saved.add(id)
      try {
        writeWhole(join(this.savedDir, `${id}.txt`), t.words(SAVED_LINES))
      } catch {}
    }
  }

  // ---------------------------------------------------------------- leaving

  /** A host with no terminals and nobody connected has no reason to stay. */
  private maybeLeave(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.terms.size > 0) return
    if (this.retiring) this.idleTimer = setTimeout(() => this.leave(), 100)
    else if (this.clients.size === 0) this.idleTimer = setTimeout(() => this.leave(), 10_000)
  }

  leave(code = 0): void {
    this.saveScreens()
    this.diary.note()
    clearInterval(this.saver)
    clearInterval(this.heart)
    this.record = null
    try {
      const rec = JSON.parse(readFileSync(this.recordPath, 'utf8')) as HostRecord
      if (rec.pid === process.pid) rmSync(this.recordPath, { force: true })
    } catch {}
    rmSync(this.cfg.socketPath, { force: true })
    rmSync(this.eventsPath, { force: true })
    process.exit(code)
  }
}
