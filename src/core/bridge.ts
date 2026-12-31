import type { Letter } from './files'
import type { Command } from './keys'
import type { CommandRecord, TermInfo } from './protocol'
import type { AppState } from './state'
import type { Trace } from './session'
import type { Update } from './update'
import type { Entry } from './tree'
import type { Workspace } from './workspace'
import type { Doc } from '../main/docs'
import type { FolderInfo } from '../main/folders'

export interface Draft {
  text: string
  base: string
  tag: string | null
}

/** Everything the interface may ask of the app. Nothing else is reachable from it. */
export interface Bridge {
  start(): Promise<{ state: AppState; terms: TermInfo[]; silent: string[]; home: string; shells: string[]; test: boolean; drafts: Record<string, Draft>; quitting: boolean; version: string; update: Update }>
  save(patch: Partial<AppState>): void

  /** With `claude`, starts Claude Code with that first message, which may be empty. `like` gives it the tools of another terminal. */
  create(o: { id: string; cwd: string; claude?: string; run?: string; task?: string; env?: string; file?: string | null; like?: string; from?: string | null }): Promise<TermInfo>
  /** Starts a terminal again as `next`, in another environment. The old one is left for the caller to close. */
  switchEnv(id: string, next: string, to: { env?: string; file?: string | null }): Promise<TermInfo>
  /** For the record: someone moved this terminal. */
  moved(id: string, event: 'sent_to_background' | 'put_on_desk'): void

  folder(path: string): Promise<FolderInfo>
  /** `names` are the ones in its settings file, as they were shown. */
  agree(folder: string, seen: Workspace, names: string[]): Promise<FolderInfo>
  decline(folder: string, seen: Workspace, names: string[]): void
  saveWorkspace(folder: string, w: Workspace): Promise<FolderInfo>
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

  /** `looking` when it is on screen for someone to see. */
  readDoc(path: string, looking?: boolean): Promise<Doc | null>
  /** Saves only if the file is still the version `tag` names. Null says there is none. What is there now comes back. */
  saveDoc(path: string, text: string, tag: string | null): Promise<{ saved: boolean; doc: Doc | null }>
  /** Words typed and not saved, kept by the app in case the window goes away. */
  draft(path: string, d: Draft | null): void
  /** Look for a new version now, and say how it went. */
  checkUpdate(): Promise<Update>
  /** Put the new version in place and open it. Terminals keep running. */
  restartToUpdate(): void
  /** Quit without asking again, or not after all. */
  quitNow(): void
  quitLater(): void
  letters(roots: string[]): Promise<{ files: Record<string, Letter>; plain: string[] }>

  day(date: string): Promise<{ text: string; before: string; first: string } | null>
  showRecord(date: string): void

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
  /** Files agents wrote that nobody has opened since. True for ones they made. */
  | { t: 'touched'; files: Record<string, boolean> }
  | { t: 'command'; command: Command }
  /** Bring this terminal forward. Someone clicked its notification. */
  | { t: 'show'; id: string }
  | { t: 'full'; on: boolean }
  /** Someone is quitting, and there are words that are not saved. */
  | { t: 'quitting' }
  | { t: 'update'; update: Update }
  /** Someone chose Check for Updates. */
  | { t: 'look-for-update' }
  /** Something to tell the person, in words. */
  | { t: 'say'; text: string }
