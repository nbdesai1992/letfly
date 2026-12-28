import type { Command } from './keys'
import type { CommandRecord, TermInfo } from './protocol'
import type { AppState } from './state'
import type { Entry } from './tree'

/** Everything the interface may ask of the app. Nothing else is reachable from it. */
export interface Bridge {
  start(): Promise<{ state: AppState; terms: TermInfo[]; home: string; shells: string[]; test: boolean }>
  save(patch: Partial<AppState>): void

  create(o: { id: string; cwd: string; launch?: string }): Promise<TermInfo>
  attach(id: string): void
  detach(id: string): void
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  ack(id: string, bytes: number): void
  closeTerm(id: string): void
  clearTerm(id: string): void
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
  | { t: 'snapshot'; id: string; cols: number; rows: number; data: string }
  | { t: 'bell'; id: string }
  | { t: 'exit'; id: string; code: number }
  | { t: 'lost'; ids: string[] }
  | { t: 'files'; dir: string }
  | { t: 'command'; command: Command }
  | { t: 'full'; on: boolean }
