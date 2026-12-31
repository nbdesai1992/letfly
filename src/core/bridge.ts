import type { Command } from './keys'
import type { CommandRecord, TermInfo } from './protocol'
import type { AppState } from './state'
import type { Trace } from './session'
import type { Entry } from './tree'

/** Everything the interface may ask of the app. Nothing else is reachable from it. */
export interface Bridge {
  start(): Promise<{ state: AppState; terms: TermInfo[]; silent: string[]; home: string; shells: string[]; test: boolean }>
  save(patch: Partial<AppState>): void

  /** With `claude`, starts Claude Code with that first message, which may be empty. */
  create(o: { id: string; cwd: string; claude?: string; task?: string }): Promise<TermInfo>
  attach(id: string, n: number): void
  detach(id: string): void
  /** With `raw`, each character is one byte. */
  write(id: string, data: string, raw?: boolean): void
  resize(id: string, cols: number, rows: number): void
  ack(id: string, bytes: number): void
  closeTerm(id: string): void
  /** Give up on a host that does not answer, and start its terminals again. */
  restartTerms(id: string): void
  clearTerm(id: string): void
  /** The person was reading here, and now looks elsewhere. */
  left(id: string): void
  mark(id: string, as: 'seen' | 'unread' | 'done'): void
  /** Pick up the Claude session that was here before a restart. */
  resume(id: string): void
  /** The story of a terminal's Claude session, from Claude Code's own record. */
  trace(id: string): Promise<Trace | null>
  /** Seconds since anyone touched this Mac. */
  idle(): Promise<number>
  commands(id: string): Promise<CommandRecord[]>
  theme(c: { fg: string; bg: string; cursor: string }): void

  list(dir: string): Promise<Entry[]>
  watch(dirs: string[]): void
  make(dir: string, name: string, folder: boolean): Promise<string>
  openOutside(path: string): void
  pickFolder(): Promise<string[]>
  openLink(url: string): void
  pathOf(file: File): string
  windowFull(): Promise<boolean>

  on(fn: (e: AppEvent) => void): () => void
  onData(fn: (id: string, bytes: Uint8Array) => void): () => void
}

export type AppEvent =
  | { t: 'info'; id: string; patch: Partial<TermInfo> }
  | { t: 'snapshot'; id: string; n?: number; cols: number; rows: number; data: string; left?: number | null }
  | { t: 'bell'; id: string }
  | { t: 'exit'; id: string; code: number }
  | { t: 'lost'; ids: string[] }
  /** Their host stopped answering, or started again. They share it, so a restart affects them all. */
  | { t: 'silent'; ids: string[]; on: boolean }
  /** These need drawing again. With `restarted`, their programs ended and the shells are new. */
  | { t: 'again'; terms: TermInfo[]; restarted: boolean }
  | { t: 'files'; dir: string }
  | { t: 'command'; command: Command }
  /** Bring this terminal forward. Someone clicked its notification. */
  | { t: 'show'; id: string }
  | { t: 'full'; on: boolean }
