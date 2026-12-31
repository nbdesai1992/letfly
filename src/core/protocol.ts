import type { Agent } from './agent'
import type { Env } from './envs'
/**
 * Messages between the app and the terminal host.
 *
 * A frame is a 4-byte length, a kind byte, then the body. Control messages are
 * JSON. Terminal output is raw bytes, because it is most of the traffic.
 */

/** Raise this only when an old host could no longer understand a new app. */
export const PROTOCOL = 1

export const KIND_JSON = 0
export const KIND_DATA = 1

/** A frame bigger than this is a bug or an attack, never real traffic. */
export const MAX_FRAME = 64 * 1024 * 1024

export interface TermInfo {
  id: string
  pid: number
  shell: string
  cwd: string
  title: string
  /** The command running in front of the shell, or null when the shell is idle. */
  running: string | null
  /** The command before that, so two idle shells in one folder can be told apart. */
  last: string | null
  /** Exit code of the last command, when the shell reports it. */
  lastCode: number | null
  cols: number
  rows: number
  createdAt: number
  /** True while a full-screen program such as vim is showing. */
  alt: boolean
  /** True once the shell has loaded the person's files and shown a prompt. */
  ready: boolean
  /** The Claude Code session in it, if there is one. */
  agent: Agent | null
  /** When a plain program rang the bell, until you look. */
  rang: number | null
  /** A Claude session that was here before the Mac restarted, and can be picked up again. */
  resume: Resume | null
  /** The environment it was started in. Null is the login shell. */
  env: { id: string; label: string; at?: string; inside?: true } | null
  /** The settings file whose values it was given. Its name only. */
  settingsFile: string | null
}

/** A file an agent wrote, for the marks in the Explorer. */
export interface Touched {
  path: string
  made: boolean
}

export interface Resume {
  session: string
  title: string | null
  /** The folder it was started in. */
  cwd?: string
}

export interface CreateOptions {
  id: string
  cwd: string
  cols: number
  rows: number
  shell?: string
  /** A command typed into the shell once it is ready. */
  launch?: string
  /** Start Claude Code once the shell is ready, with this as its first message, or none. */
  claude?: string
  /** Old text to show above a fresh shell, after a reboot. */
  restore?: string
  resume?: Resume
  /** Open Claude Code as soon as the shell is ready, with this conversation if there is one, and the options it had. */
  carryOn?: { session: string | null; args: string[] }
  env?: Env | null
  settingsFile?: string | null
  /** Values from a settings file. They go straight into the shell's environment and are never written anywhere. */
  vars?: Record<string, string>
  /** The terminal that was in front when this one was started. */
  from?: string | null
}

export type ToHost =
  | { t: 'hello'; v: number; token: string }
  | { t: 'create'; rq: number; opts: CreateOptions }
  /** `n` comes back with the snapshot, so a late one for an earlier look is told apart. */
  | { t: 'attach'; id: string; n?: number }
  | { t: 'detach'; id: string }
  /** With `raw`, each character is one byte. */
  | { t: 'write'; id: string; data: string; raw?: boolean }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'ack'; id: string; bytes: number }
  | { t: 'close'; id: string }
  | { t: 'clear'; id: string }
  /** The person was reading here, and now looks elsewhere. */
  | { t: 'left'; id: string }
  /** The person read it, or marked it by hand. */
  | { t: 'mark'; id: string; as: 'seen' | 'unread' | 'done' }
  /** Pick up the Claude session that was here. Only ever sent because someone clicked. */
  | { t: 'resume'; id: string }
  | { t: 'theme'; fg: string; bg: string; cursor: string }
  | { t: 'commands'; rq: number; id: string }
  /** Everything on its screen, as text that can be shown again. */
  | { t: 'words'; rq: number; id: string }
  /** Which folders are open, so the record can name them, and whether to keep one at all. */
  | { t: 'about'; roots: string[]; record: boolean }
  | { t: 'note'; id: string; event: 'sent_to_background' | 'put_on_desk' }
  /** The screen was locked, or unlocked. */
  | { t: 'locked'; on: boolean }
  /** The person opened this file, so it needs no mark any more. */
  | { t: 'looked'; path: string }
  | { t: 'retire' }

export interface CommandRecord {
  at: number
  text: string
  /** Null while it is still running. */
  code: number | null
  ms: number | null
}

export type FromHost =
  /** `beats` means this host sends a beat every few seconds, so silence can be trusted to mean trouble. */
  | { t: 'hello'; v: number; version: string; terms: TermInfo[]; beats?: boolean; touched?: Touched[] }
  | { t: 'touched'; files: Touched[] }
  | { t: 'beat' }
  | { t: 'refused'; reason: string }
  | { t: 'created'; re: number; info: TermInfo }
  | { t: 'failed'; re: number; error: string }
  /** `left` is how many lines have come since the person stopped looking. */
  | { t: 'snapshot'; id: string; n?: number; cols: number; rows: number; data: string; left?: number | null }
  | { t: 'info'; id: string; patch: Partial<TermInfo> }
  | { t: 'bell'; id: string }
  | { t: 'exit'; id: string; code: number }
  /** An event as Claude Code sent it. Only for tests, and only when they ask for it. */
  | { t: 'agent'; id: string; event: Record<string, unknown> }
  /** It just finished, or just started to need someone. */
  | { t: 'news'; id: string; news: 'back' | 'ask' }
  | { t: 'commands'; re: number; list: CommandRecord[] }
  | { t: 'words'; re: number; text: string }

const enc = new TextEncoder()
const dec = new TextDecoder()

export function frameJson(msg: ToHost | FromHost): Uint8Array {
  const body = enc.encode(JSON.stringify(msg))
  const out = new Uint8Array(5 + body.length)
  new DataView(out.buffer).setUint32(0, body.length + 1)
  out[4] = KIND_JSON
  out.set(body, 5)
  return out
}

export function frameData(id: string, bytes: Uint8Array): Uint8Array {
  const name = enc.encode(id)
  if (name.length > 255) throw new Error('terminal id is too long')
  const out = new Uint8Array(6 + name.length + bytes.length)
  new DataView(out.buffer).setUint32(0, 2 + name.length + bytes.length)
  out[4] = KIND_DATA
  out[5] = name.length
  out.set(name, 6)
  out.set(bytes, 6 + name.length)
  return out
}

export type Frame<M> = { kind: 'json'; msg: M } | { kind: 'data'; id: string; bytes: Uint8Array }

/** Turns a byte stream back into frames, however the stream was cut up. */
export class FrameReader<M> {
  private parts: Uint8Array[] = []
  private size = 0

  push(chunk: Uint8Array): Frame<M>[] {
    this.parts.push(chunk)
    this.size += chunk.length
    const out: Frame<M>[] = []
    for (;;) {
      if (this.size < 4) break
      const buf = this.joined()
      const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0)
      if (len < 1 || len > MAX_FRAME) throw new Error(`bad frame length ${len}`)
      if (this.size < 4 + len) break
      out.push(decodeBody<M>(buf.subarray(4, 4 + len)))
      const rest = buf.subarray(4 + len)
      this.parts = rest.length ? [rest] : []
      this.size = rest.length
    }
    return out
  }

  private joined(): Uint8Array {
    if (this.parts.length === 1) return this.parts[0]!
    const all = new Uint8Array(this.size)
    let at = 0
    for (const p of this.parts) {
      all.set(p, at)
      at += p.length
    }
    this.parts = [all]
    return all
  }
}

function decodeBody<M>(body: Uint8Array): Frame<M> {
  const kind = body[0]
  if (kind === KIND_JSON) return { kind: 'json', msg: JSON.parse(dec.decode(body.subarray(1))) as M }
  if (kind === KIND_DATA) {
    const n = body[1] ?? 0
    if (body.length < 2 + n) throw new Error('data frame is cut short')
    return { kind: 'data', id: dec.decode(body.subarray(2, 2 + n)), bytes: body.slice(2 + n) }
  }
  throw new Error(`unknown frame kind ${kind}`)
}

/** Can an app that speaks `ours` use a host that speaks `theirs`? Hosts outlive apps, so older is fine. */
export function canSpeak(ours: number, theirs: number, oldest = 1): boolean {
  return Number.isInteger(theirs) && theirs >= oldest && theirs <= ours
}
