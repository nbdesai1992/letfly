import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { Terminal } from '@xterm/headless'
import { Hosts, type HostSource } from '../../src/main/hosts'
import type { Agent } from '../../src/core/agent'
import type { CreateOptions, FromHost, TermInfo } from '../../src/core/protocol'

const root = resolve(import.meta.dirname, '../..')
const electron = createRequire(import.meta.url)('electron') as unknown as string

export const source: HostSource = {
  bundle: null,
  exe: electron,
  script: join(root, 'out/main/host.js'),
  resources: join(root, 'resources'),
  version: 'test'
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function until<T>(what: string, fn: () => T | undefined | false | null | Promise<T | undefined | false | null>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`gave up waiting for ${what}`)
    await sleep(15)
  }
}

/** A home folder of its own. Tests must never load, or write to, the real one. */
export function makeHome(): string {
  const home = realpathSync(mkdtempSync('/tmp/lh-'))
  mkdirSync(join(home, '.local/bin'), { recursive: true })
  mkdirSync(join(home, '.config/fish'), { recursive: true })
  mkdirSync(join(home, 'work; one/ünï code'), { recursive: true })
  writeFileSync(join(home, '.local/bin/claude'), '#!/bin/sh\necho the real one\n')
  chmodSync(join(home, '.local/bin/claude'), 0o755)
  // Like a real setup: it puts the folder with the real claude first.
  writeFileSync(join(home, '.zshrc'), 'export PATH="$HOME/.local/bin:$PATH"\nexport MINE=loaded\nSAVEHIST=100\nHISTSIZE=100\nsetopt INC_APPEND_HISTORY\n')
  writeFileSync(join(home, '.bash_profile'), 'export PATH="$HOME/.local/bin:$PATH"\nexport MINE=loaded\n')
  writeFileSync(join(home, '.config/fish/config.fish'), 'set -gx PATH $HOME/.local/bin $PATH\nset -gx MINE loaded\n')
  return home
}

/** A host of its own in a folder of its own, with a stand-in for the window. */
export class Rig {
  dir = mkdtempSync('/tmp/lf-')
  home: string
  hosts: Hosts
  exits = new Map<string, number>()
  bells = 0
  news: string[] = []
  touched = new Map<string, boolean>()
  silent = new Set<string>()
  screens = new Map<string, Terminal>()
  private n = 0

  constructor(o: { src?: HostSource; identity?: string; dir?: string; home?: string } = {}) {
    if (o.dir) this.dir = o.dir
    this.home = o.home ?? makeHome()
    if (this.home === homedir()) throw new Error('a test tried to use the real home folder')
    const env = { ...process.env, HOME: this.home, LETFLY_TEST_RAW: '1' }
    this.hosts = new Hosts(this.dir, o.src ?? source, o.identity ?? 'test-boot|test-login', env)
    this.wire()
  }

  private wire(): void {
    this.hosts.onMessage = (m: FromHost) => {
      if (m.t === 'exit') this.exits.set(m.id, m.code)
      if (m.t === 'bell') this.bells++
      if (m.t === 'touched') for (const f of m.files) this.touched.set(f.path, f.made)
      if (m.t === 'news') this.news.push(`${m.id} ${m.news}`)
      if (m.t === 'snapshot') {
        const s = new Terminal({ cols: m.cols, rows: m.rows, scrollback: 10_000, allowProposedApi: true })
        s.write(m.data)
        this.screens.set(m.id, s)
      }
    }
    this.hosts.onSilent = (ids, on) => ids.forEach((id) => (on ? this.silent.add(id) : this.silent.delete(id)))
    this.hosts.onData = (id, bytes) => {
      this.screens.get(id)?.write(bytes, () => this.hosts.of(id)?.send({ t: 'ack', id, bytes: bytes.length }))
    }
  }

  async open(opts: Partial<CreateOptions> = {}): Promise<string> {
    const id = opts.id ?? `t${++this.n}`
    await this.hosts.create({ id, cwd: '/tmp', cols: 80, rows: 24, ...opts })
    await until('the shell to be ready', () => this.info(id)?.ready)
    return id
  }

  async watch(id: string): Promise<Terminal> {
    this.screens.delete(id)
    this.hosts.of(id)!.send({ t: 'attach', id })
    return until('a snapshot', () => this.screens.get(id))
  }

  type(id: string, data: string): void {
    this.hosts.of(id)!.send({ t: 'write', id, data })
  }

  /** Put the stand-in where the real claude would be. */
  standIn(): void {
    copyFileSync(join(root, 'tests/stand-in/claude'), join(this.home, '.local/bin/claude'))
  }

  /** Tell the stand-in in a terminal what to do. */
  tell(id: string, ...steps: Record<string, unknown>[]): void {
    mkdirSync(join(this.home, 'ctl'), { recursive: true })
    appendFileSync(join(this.home, 'ctl', id), steps.map((s) => JSON.stringify(s) + '\n').join(''))
  }

  /** Wait for a session to reach a state. */
  state(id: string, st: string, ms = 10_000): Promise<Agent> {
    return until(`${id} to be ${st}, not ${this.info(id)?.agent?.st}`, () => (this.info(id)?.agent?.st === st ? this.info(id)!.agent! : null), ms)
  }

  info(id: string): TermInfo {
    return this.hosts.of(id)!.terms.get(id)!
  }

  async run(id: string, cmd: string, ms = 10_000): Promise<{ code: number | null; text: string }> {
    const before = (await this.hosts.of(id)!.commands(id)).length
    this.type(id, cmd + '\r')
    const rec = await until(`"${cmd}" to finish`, async () => {
      const list = await this.hosts.of(id)!.commands(id)
      const r = list[before]
      return r && r.ms !== null ? r : null
    }, ms)
    return { code: rec.code, text: rec.text }
  }

  text(id: string): string {
    const b = this.screens.get(id)!.buffer.active
    const out: string[] = []
    for (let i = 0; i < b.length; i++) out.push(b.getLine(i)!.translateToString(true))
    return out.join('\n').trimEnd()
  }

  async end(): Promise<void> {
    for (const t of this.hosts.terms) this.hosts.of(t.id)?.send({ t: 'close', id: t.id })
    await until('terminals to close', () => this.hosts.terms.length === 0, 6000).catch(() => {})
    this.hosts.each((c) => {
      try {
        process.kill(c.record.pid, 'SIGTERM')
      } catch {}
    })
    this.hosts.disconnect()
    await sleep(100)
    rmSync(this.dir, { recursive: true, force: true })
    rmSync(this.home, { recursive: true, force: true })
  }
}
