import { existsSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { readState, type AppState } from '../core/state'
import { writeWhole } from '../host/server'

/** The app's memory, in one readable file. */
export class Store {
  state: AppState
  private path: string
  private timer: NodeJS.Timeout | null = null

  constructor(dir: string) {
    this.path = join(dir, 'state.json')
    let raw: unknown = null
    if (existsSync(this.path))
      try {
        raw = JSON.parse(readFileSync(this.path, 'utf8'))
      } catch {
        // Keep the damaged file for a look, and start clean.
        renameSync(this.path, `${this.path}.damaged`)
      }
    this.state = readState(raw)
  }

  set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch }
    this.timer ??= setTimeout(() => this.flush(), 200)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    writeWhole(this.path, JSON.stringify(this.state, null, 1))
  }
}
