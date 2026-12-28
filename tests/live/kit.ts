import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { Rig, sleep, until } from '../host/kit'
import type { FromHost } from '../../src/core/protocol'

/**
 * Real Claude Code in a scratch folder. Uses the person's own plan, so never part of the normal run.
 *
 * These tests never grant Claude anything. The scratch folder sits inside one the person has
 * already trusted, and every permission question is answered with no.
 */
const SCRATCH = process.env.LETFLY_SCRATCH ?? ''

export class Live {
  rig = new Rig()
  folder = Live.scratch()
  events: Record<string, any>[] = []
  id = ''

  private static scratch(): string {
    if (!SCRATCH) throw new Error('Set LETFLY_SCRATCH to a folder inside one you already trust in Claude Code.')
    mkdirSync(SCRATCH, { recursive: true })
    return realpathSync(mkdtempSync(join(SCRATCH, 's-')))
  }

  async end(): Promise<void> {
    await this.rig.end()
    rmSync(this.folder, { recursive: true, force: true })
  }

  async start(args = '', term?: string, env = ''): Promise<void> {
    const old = this.rig.hosts.onMessage
    if (!this.id)
      this.rig.hosts.onMessage = (m: FromHost) => {
        old(m)
        if (m.t === 'agent') this.events.push({ at: Date.now(), term: m.id, ...m.event })
      }
    this.id = await this.rig.open({ id: term ?? 'claude', cwd: this.folder, cols: 110, rows: 36 })
    await this.rig.watch(this.id)
    // The shell has a throwaway home. Only Claude itself gets the real one, to find its sign-in.
    rmSync(join(this.rig.home, '.local/bin/claude'), { force: true })
    await this.rig.run(this.id, `export PATH="$LETFLY_BIN:${homedir()}/.local/bin:$PATH"`)
    this.rig.type(this.id, `${env} HOME=${homedir()} claude --model haiku ${args}\r`)
    const seen = this.events.length
    await until('Claude to start', async () => {
      if (/Trust this folder\?/.test(this.screen())) throw new Error('This folder is not trusted yet. The test will not decide that.')
      return this.events.slice(seen).some((e) => e.hook_event_name === 'SessionStart')
    }, 40_000).catch((e: Error) => {
      throw new Error(`${e.message}\n${this.screen()}`)
    })
    await sleep(1200)
  }

  screen(): string {
    const t = this.rig.screens.get(this.id)!
    const b = t.buffer.active
    return Array.from({ length: t.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? '').join('\n')
  }

  async say(text: string): Promise<void> {
    this.rig.type(this.id, text)
    await sleep(350)
    this.rig.type(this.id, '\r')
  }

  wait(name: string, after = 0, ok: (e: Record<string, any>) => boolean = () => true, ms = 90_000): Promise<Record<string, any>> {
    return until(name, () => this.events.slice(after).find((e) => e.hook_event_name === name && ok(e)), ms)
  }
}
