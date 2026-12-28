import { watch, type FSWatcher } from 'node:fs'
import { access, lstat, mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { shell } from 'electron'
import { arrange, badName, wouldRun, type Entry } from '../core/tree'

export async function list(dir: string): Promise<Entry[]> {
  const found = await readdir(dir, { withFileTypes: true })
  return arrange(
    await Promise.all(
      found.map(async (e) => {
        if (!e.isSymbolicLink()) return { name: e.name, dir: e.isDirectory() }
        const to = await stat(join(dir, e.name)).catch(() => null)
        return { name: e.name, dir: !!to?.isDirectory(), link: true }
      })
    )
  )
}

/** Make a file or folder. Never replaces anything that is there. */
export async function make(dir: string, name: string, folder: boolean): Promise<string> {
  const why = badName(name, await list(dir))
  if (why) throw new Error(why)
  const path = join(dir, name.trim())
  if (folder) {
    if (await lstat(path).catch(() => null)) throw new Error(`“${name}” already exists here.`)
    await mkdir(path, { recursive: true })
  } else {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, '', { flag: 'wx' })
  }
  return path
}

/** Open in the Mac's own app for it. Something that would run is shown in Finder instead. */
export async function openOutside(path: string): Promise<void> {
  if (!isAbsolute(path) || normalize(path) !== path) return
  const s = await stat(path).catch(() => null)
  if (!s) return
  // A link is judged by what it points to.
  const real = await realpath(path).catch(() => path)
  const runs = wouldRun(path) || wouldRun(real) || (s.isFile() && (await access(path, constants.X_OK).then(() => true, () => false)))
  if (s.isDirectory() || runs) shell.showItemInFolder(path)
  else await shell.openPath(path)
}

/** Watches the folders that are open in the Explorer, and only those. */
export class Watch {
  private on = new Map<string, FSWatcher>()
  private due = new Map<string, NodeJS.Timeout>()
  constructor(private changed: (dir: string) => void) {}

  set(dirs: string[]): void {
    const want = new Set(dirs)
    for (const [d, w] of this.on)
      if (!want.has(d)) {
        w.close()
        this.on.delete(d)
      }
    for (const d of want) {
      if (this.on.has(d)) continue
      try {
        const w = watch(d, { persistent: false }, () => this.soon(d))
        w.on('error', () => {
          w.close()
          this.on.delete(d)
          this.changed(d)
        })
        this.on.set(d, w)
      } catch {}
    }
  }

  /** Many changes at once, such as an install, become one refresh. */
  private soon(d: string): void {
    if (this.due.has(d)) return
    this.due.set(
      d,
      setTimeout(() => {
        this.due.delete(d)
        this.changed(d)
      }, 120)
    )
  }

  stop(): void {
    this.set([])
    for (const t of this.due.values()) clearTimeout(t)
  }
}
