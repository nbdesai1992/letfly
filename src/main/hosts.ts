import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { PROTOCOL, canSpeak, type CreateOptions, type FromHost, type TermInfo } from '../core/protocol'
import { CONNECTING, CREATE, Listener } from '../core/steady'
import { HostClient, Unanswered } from '../host/client'
import type { HostConfig, HostRecord } from '../host/server'
import { bootOf, sessionIdentity } from '../mac/identity'

const run = promisify(execFile)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface HostSource {
  /** The .app to copy for the host, or null to run straight from where we are (development). */
  bundle: string | null
  /** The program to run, relative to the bundle, or absolute without one. */
  exe: string
  /** The host script, relative to the bundle, or absolute without one. */
  script: string
  /** Folder holding `shell` and `bin`, relative to the bundle, or absolute without one. */
  resources: string
  version: string
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The Mac has restarted since, so nothing from then can still be running. When in doubt, no. */
const before = (a: string, b: string): boolean => bootOf(a) !== bootOf(b) && ![bootOf(a), bootOf(b)].includes('unknown')

/** A newer build with the same version number is still a different program. */
export function buildKey(src: HostSource): string {
  const script = src.bundle ? join(src.bundle, src.script) : src.script
  const h = createHash('sha256').update(readFileSync(script)).update(src.version)
  if (src.bundle) h.update(String(statSync(join(src.bundle, src.exe)).size))
  return `${src.version}-${h.digest('hex').slice(0, 8)}`
}

/**
 * Finds, starts and talks to terminal hosts. There is one current host for new
 * terminals, and possibly older ones that stay until their last terminal closes.
 */
export class Hosts {
  private clients = new Map<string, HostClient>()
  private owner = new Map<string, HostClient>()
  private primary: HostClient | null = null
  private starting: Promise<HostClient> | null = null
  private ears = new Map<HostClient, Listener>()
  /** Hosts from last time that are running and have not answered yet. */
  private quiet = new Map<string, HostRecord>()
  private timer: NodeJS.Timeout | null = null
  onMessage: (m: FromHost) => void = () => {}
  onData: (id: string, bytes: Uint8Array) => void = () => {}
  /** Called for every host as it joins, old or new. */
  onJoin: (c: HostClient) => void = () => {}
  /** The connection dropped and was made again. These terminals are fine, but need drawing again. */
  onBack: (terms: TermInfo[]) => void = () => {}
  /** These terminals' host stopped answering, or started again. Nothing is killed: their work may still be in it. */
  onSilent: (ids: string[], silent: boolean) => void = () => {}
  /** A host from an older build is running, will not answer, and cannot say what it holds. */
  unsure = false
  /** A host died and took these terminals with it. */
  onLost: (ids: string[]) => void = () => {}

  constructor(
    private dataDir: string,
    private src: HostSource,
    private identity = sessionIdentity(),
    private env: NodeJS.ProcessEnv = process.env
  ) {
    mkdirSync(join(dataDir, 'run'), { recursive: true, mode: 0o700 })
  }

  get terms(): TermInfo[] {
    return [...this.clients.values()].flatMap((c) => [...c.terms.values()].filter((t) => this.owner.get(t.id) === c))
  }

  /** Terminals held by hosts from last time that have not answered yet. */
  waiting(): string[] {
    return [...this.quiet.values()].flatMap((r) => r.ids ?? [])
  }

  /** Reconnect to every host still running. Returns the terminals they hold. */
  async adopt(): Promise<TermInfo[]> {
    const dir = join(this.dataDir, 'run')
    const records = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => {
        try {
          return [JSON.parse(readFileSync(join(dir, f), 'utf8')) as HostRecord]
        } catch {
          return []
        }
      })
      .sort((a, b) => b.startedAt - a.startedAt)
    await Promise.all(
      records.map(async (rec) => {
        // Its number may belong to some other program by now, so being alive is not enough.
        if (!alive(rec.pid) || before(rec.identity, this.identity)) return this.strike(rec)
        if (!canSpeak(PROTOCOL, rec.protocol)) return
        try {
          this.join(await HostClient.open(rec, 3000))
        } catch (e) {
          if (!(e instanceof Unanswered)) return this.strike(rec)
          if (!rec.ids) this.unsure = true
          this.quiet.set(rec.hostId, rec)
        }
      })
    )
    for (const rec of records) {
      const c = this.clients.get(rec.hostId)
      if (c) this.settleRole(c)
    }
    for (const rec of this.quiet.values()) void this.reach(rec)
    if (!this.unsure) void this.sweep(buildKey(this.src))
    return this.terms
  }

  private strike(rec: HostRecord): void {
    rmSync(join(this.dataDir, 'run', `${rec.hostId}.json`), { force: true })
  }

  /** One host takes new terminals. Any other stays only until its last terminal closes. */
  private settleRole(c: HostClient): void {
    if (this.primary === c) return
    if (!this.primary && !this.starting && c.record.hostId.startsWith(buildKey(this.src) + '-') && c.record.identity === this.identity) this.primary = c
    else c.send({ t: 'retire' })
  }

  /** Keep trying a host that was silent when we started. */
  private async reach(rec: HostRecord): Promise<void> {
    while (this.quiet.has(rec.hostId)) {
      try {
        const c = await HostClient.open(rec, CONNECTING)
        if (!this.quiet.delete(rec.hostId)) return c.close()
        this.join(c)
        this.settleRole(c)
        this.onSilent(rec.ids ?? [], false)
        this.onBack([...c.terms.values()])
      } catch (e) {
        if (e instanceof Unanswered && alive(rec.pid)) continue
        if (!this.quiet.delete(rec.hostId)) return
        this.strike(rec)
        this.onSilent(rec.ids ?? [], false)
        if (rec.ids?.length) this.onLost(rec.ids)
      }
    }
  }

  private held(c: HostClient): string[] {
    return [...this.owner].filter(([, o]) => o === c).map(([id]) => id)
  }

  private join(c: HostClient): void {
    this.clients.set(c.record.hostId, c)
    for (const id of c.terms.keys()) if (!this.owner.has(id)) this.owner.set(id, c)
    if (c.beats) {
      this.ears.set(c, new Listener(Date.now()))
      this.timer ??= setInterval(() => this.listen(), 1000)
    }
    c.onHeard = () => {
      if (!this.ears.get(c)?.heard(Date.now())) return
      this.settleRole(c)
      this.onSilent(this.held(c), false)
    }
    // A host that was given up on may wake and mention a terminal that now lives elsewhere.
    c.onData = (id, bytes) => {
      if (this.owner.get(id) === c) this.onData(id, bytes)
    }
    this.onJoin(c)
    c.onMessage = (m) => {
      if ('id' in m && this.owner.get(m.id) !== c) return
      if (m.t === 'exit') this.owner.delete(m.id)
      this.onMessage(m)
    }
    c.onClose = () => {
      const had = this.held(c)
      if (this.ears.get(c)?.silent) this.onSilent(had, false)
      this.ears.delete(c)
      this.clients.delete(c.record.hostId)
      const first = this.primary === c
      if (first) this.primary = null
      for (const id of had) this.owner.delete(id)
      void this.again(c.record, had, first)
    }
  }

  private listen(): void {
    const now = Date.now()
    for (const [c, ear] of this.ears) if (ear.tick(now)) this.hush(c)
  }

  private hush(c: HostClient): void {
    const ear = this.ears.get(c)
    if (ear) ear.silent = true
    if (this.primary === c) this.primary = null
    this.onSilent(this.held(c), true)
  }

  /** The person chose to give up on a silent host. What it was running stops, and its terminals come back fresh. */
  restart(id: string): void {
    const c = this.owner.get(id)
    const rec = c ? (this.ears.get(c)?.silent ? c.record : null) : [...this.quiet.values()].find((r) => r.ids?.includes(id))
    if (rec) process.kill(rec.pid, 'SIGKILL')
  }

  /** The line went dead. If the host is still there, pick it up again. If not, say what was lost. */
  private async again(rec: HostRecord, had: string[], first: boolean): Promise<void> {
    let lost = had
    let silent = false
    for (let i = 0; i < 4 && had.length && alive(rec.pid); i++) {
      const c = await HostClient.open(rec, 3000).catch((e: unknown) => ((silent = e instanceof Unanswered), null))
      if (c) {
        silent = false
        this.join(c)
        if (first) this.primary ??= c
        lost = had.filter((id) => !c.terms.has(id))
        this.onBack(had.flatMap((id) => c.terms.get(id) ?? []))
        break
      }
      await sleep(150)
    }
    // Still there, and saying nothing. Its terminals may be alive, so wait for it and do not start them twice.
    if (silent && alive(rec.pid)) {
      this.quiet.set(rec.hostId, { ...rec, ids: had })
      this.onSilent(had, true)
      void this.reach({ ...rec, ids: had })
      return
    }
    if (!alive(rec.pid)) this.strike(rec)
    if (lost.length) this.onLost(lost)
  }

  private current(): Promise<HostClient> {
    if (this.primary) return Promise.resolve(this.primary)
    this.starting ??= this.launch().finally(() => (this.starting = null))
    return this.starting
  }

  /**
   * Have a host ready before anyone asks for a terminal. macOS checks every new
   * copy the first time it runs, which takes a couple of seconds after an update.
   */
  prepare(): void {
    void this.current().catch(() => {})
  }

  /** Where copies are kept. Tests share one, so macOS checks it once. */
  private get copies(): string {
    return process.env.LETFLY_TEST_COPIES || join(this.dataDir, 'hosts')
  }

  /** Copy ourselves aside, so replacing the app later cannot touch a running host. */
  private async settle(key: string): Promise<{ exe: string; script: string; resources: string }> {
    const { bundle, exe, script, resources } = this.src
    if (!bundle) return { exe, script, resources }
    const home = join(this.copies, key)
    const copy = join(home, basename(bundle))
    if (!existsSync(copy)) {
      mkdirSync(home, { recursive: true, mode: 0o700 })
      const tmp = `${copy}.${process.pid}.tmp`
      rmSync(tmp, { recursive: true, force: true })
      // -c makes an instant copy that shares disk space until either side changes.
      await run('/bin/cp', ['-Rc', bundle, tmp]).catch(() => run('/bin/cp', ['-R', bundle, tmp]))
      try {
        renameSync(tmp, copy)
      } catch (e) {
        // Another copy of the app got there first. Use that one.
        rmSync(tmp, { recursive: true, force: true })
        if (!existsSync(copy)) throw e
      }
    }
    return { exe: join(copy, exe), script: join(copy, script), resources: join(copy, resources) }
  }

  private async launch(): Promise<HostClient> {
    const key = buildKey(this.src)
    const at = await this.settle(key)
    const hostId = `${key}-${randomBytes(3).toString('hex')}`
    // A socket's path has a hard limit of about 104 characters.
    let socketPath = join(this.dataDir, 'run', `${hostId}.sock`)
    if (Buffer.byteLength(socketPath) > 100)
      socketPath = join(tmpdir(), `lf-${createHash('sha256').update(socketPath).digest('hex').slice(0, 16)}.sock`)
    const cfg: HostConfig = {
      dataDir: this.dataDir,
      hostId,
      version: this.src.version,
      identity: this.identity,
      socketPath,
      shellDir: join(at.resources, 'shell'),
      binDir: join(at.resources, 'bin'),
      claudeDir: join(at.resources, 'claude'),
      ...(this.env.LETFLY_TEST_RAW ? { raw: true } : {})
    }
    const log = openSync(join(this.dataDir, 'run', 'host.log'), 'a', 0o600)
    const child = spawn(at.exe, [at.script], {
      detached: true,
      stdio: ['ignore', log, log],
      cwd: homedir(),
      env: { ...this.env, ELECTRON_RUN_AS_NODE: '1', LETFLY_HOST_CONFIG: JSON.stringify(cfg) }
    })
    child.unref()
    let died = false
    child.once('error', () => (died = true))
    child.once('exit', () => (died = true))
    const file = join(this.dataDir, 'run', `${hostId}.json`)
    for (let i = 0; i < 1500; i++) {
      if (existsSync(file)) {
        const c = await HostClient.open(JSON.parse(readFileSync(file, 'utf8')) as HostRecord, CONNECTING)
        this.join(c)
        this.primary = c
        return c
      }
      if (died) break
      await sleep(20)
    }
    throw new Error('The terminal host could not start.')
  }

  /** Remove copies that belong to no running host. */
  private async sweep(key: string): Promise<void> {
    const root = this.copies
    if (process.env.LETFLY_TEST_COPIES || !existsSync(root)) return
    const used = new Set([key, ...[...this.clients.keys(), ...this.quiet.keys()].map((id) => id.slice(0, id.lastIndexOf('-')))])
    for (const d of readdirSync(root)) if (!used.has(d)) rmSync(join(root, d), { recursive: true, force: true })
  }

  async create(opts: CreateOptions): Promise<TermInfo> {
    for (let attempt = 1; ; attempt++) {
      const c = await this.current()
      this.owner.set(opts.id, c)
      let late: NodeJS.Timeout | undefined
      try {
        return await Promise.race([c.create(opts), new Promise<never>((_, no) => (late = setTimeout(() => no(new Unanswered('The terminal host is not responding.')), CREATE)))])
      } catch (e) {
        if (this.owner.get(opts.id) === c) this.owner.delete(opts.id)
        if (!(e instanceof Unanswered) || attempt > 1) throw e
        // It may wake up and do as it was asked. Ask it to undo that, and go elsewhere.
        c.send({ t: 'close', id: opts.id })
        this.hush(c)
      } finally {
        clearTimeout(late)
      }
    }
  }

  of(id: string): HostClient | undefined {
    return this.owner.get(id)
  }

  each(fn: (c: HostClient) => void): void {
    for (const c of this.clients.values()) fn(c)
  }

  disconnect(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.ears.clear()
    this.quiet.clear()
    for (const c of this.clients.values()) {
      c.onClose = () => {}
      c.close()
    }
    this.clients.clear()
    this.owner.clear()
    this.primary = null
  }
}

/** Where the pieces are, for an app running from `app.getAppPath()`. */
export function sourceOf(appPath: string, exePath: string, packaged: boolean, version: string): HostSource {
  if (!packaged)
    return {
      bundle: null,
      exe: exePath,
      script: join(appPath, 'out/main/host.js'),
      resources: join(appPath, 'resources'),
      version
    }
  const bundle = dirname(dirname(dirname(exePath)))
  return {
    bundle,
    exe: exePath.slice(bundle.length + 1),
    script: 'Contents/Resources/app/out/main/host.js',
    resources: 'Contents/Resources/letfly',
    version
  }
}
