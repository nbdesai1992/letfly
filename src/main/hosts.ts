import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { PROTOCOL, canSpeak, type CreateOptions, type FromHost, type TermInfo } from '../core/protocol'
import { HostClient } from '../host/client'
import type { HostConfig, HostRecord } from '../host/server'
import { sessionIdentity } from '../mac/identity'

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
  onMessage: (m: FromHost) => void = () => {}
  onData: (id: string, bytes: Uint8Array) => void = () => {}
  /** Called for every host as it joins, old or new. */
  onJoin: (c: HostClient) => void = () => {}
  /** The connection dropped and was made again. These terminals are fine, but need drawing again. */
  onBack: (terms: TermInfo[]) => void = () => {}
  /** True when a host is running but would not answer. Its terminals must not be started twice. */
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
    return [...this.clients.values()].flatMap((c) => [...c.terms.values()])
  }

  /** Reconnect to every host still running. Returns the terminals they hold. */
  async adopt(): Promise<TermInfo[]> {
    const key = buildKey(this.src)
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
        if (!alive(rec.pid) || !canSpeak(PROTOCOL, rec.protocol)) {
          if (!alive(rec.pid)) rmSync(join(dir, `${rec.hostId}.json`), { force: true })
          return
        }
        try {
          this.join(await HostClient.open(rec))
        } catch {
          if (alive(rec.pid)) this.unsure = true
          else rmSync(join(dir, `${rec.hostId}.json`), { force: true })
        }
      })
    )
    for (const rec of records) {
      const c = this.clients.get(rec.hostId)
      if (!c) continue
      if (!this.primary && rec.hostId.startsWith(key + '-') && rec.identity === this.identity) this.primary = c
      else c.send({ t: 'retire' })
    }
    if (!this.unsure) void this.sweep(key)
    return this.terms
  }

  private join(c: HostClient): void {
    this.clients.set(c.record.hostId, c)
    for (const id of c.terms.keys()) this.owner.set(id, c)
    c.onData = (id, bytes) => this.onData(id, bytes)
    this.onJoin(c)
    c.onMessage = (m) => {
      if (m.t === 'exit') this.owner.delete(m.id)
      this.onMessage(m)
    }
    c.onClose = () => {
      this.clients.delete(c.record.hostId)
      const first = this.primary === c
      if (first) this.primary = null
      const had = [...this.owner].filter(([, o]) => o === c).map(([id]) => id)
      for (const id of had) this.owner.delete(id)
      void this.again(c.record, had, first)
    }
  }

  /** The line went dead. If the host is still there, pick it up again. If not, say what was lost. */
  private async again(rec: HostRecord, had: string[], first: boolean): Promise<void> {
    let lost = had
    for (let i = 0; i < 4 && had.length && alive(rec.pid); i++) {
      const c = await HostClient.open(rec, 3000).catch(() => null)
      if (c) {
        this.join(c)
        if (first) this.primary ??= c
        lost = had.filter((id) => !c.terms.has(id))
        this.onBack(had.flatMap((id) => c.terms.get(id) ?? []))
        break
      }
      await sleep(150)
    }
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
      claudeDir: join(at.resources, 'claude')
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
        const c = await HostClient.open(JSON.parse(readFileSync(file, 'utf8')) as HostRecord)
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
    const used = new Set([key, ...[...this.clients.keys()].map((id) => id.slice(0, id.lastIndexOf('-')))])
    for (const d of readdirSync(root)) if (!used.has(d)) rmSync(join(root, d), { recursive: true, force: true })
  }

  async create(opts: CreateOptions): Promise<TermInfo> {
    const c = await this.current()
    const info = await c.create(opts)
    this.owner.set(info.id, c)
    return info
  }

  of(id: string): HostClient | undefined {
    return this.owner.get(id)
  }

  each(fn: (c: HostClient) => void): void {
    for (const c of this.clients.values()) fn(c)
  }

  disconnect(): void {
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
