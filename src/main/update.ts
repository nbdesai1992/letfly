import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { access, constants, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BRAND } from '../brand'
import { KEY, LIST, nextStep, readRelease, signed, type Arch, type Release, type Update } from '../core/update'

export interface Place {
  /** Where releases are. */
  from: string
  key?: string
  arch: Arch
  /** The version that is running. */
  have: string
  /** The app itself, or null when it is not a packaged one. */
  bundle: string | null
  /** Our own folder for what is on its way. */
  dir: string
}

/** Much larger than any release, and small enough not to fill a disk. */
const MOST = 1024 * 1024 * 1024
const run = (cmd: string, args: string[]): Promise<string> => new Promise((ok, no) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (e, out) => (e ? no(e) : ok(out.trim()))))

/** From the file itself. `defaults` would ask a service that can take many seconds on a busy Mac. */
const about = (app: string, key: string): Promise<string> => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents/Info.plist')])

/** A failure worth a sentence. Anything else is described in general. */
class Said extends Error {}

/**
 * Finds a newer version, fetches it, checks it, and keeps it ready. It never changes the app
 * that is running until someone chooses to restart.
 */
export class Updater {
  state: Update = { at: 'none' }
  private busy: Promise<void> | null = null

  constructor(
    private at: Place,
    private changed: (u: Update) => void = () => {}
  ) {}

  private go(u: Update): void {
    this.state = u
    this.changed(u)
  }
  private staged = (version: string): string => join(this.at.dir, version, `${BRAND.name}.app`)

  /** Look once. Asking again while it is still looking waits for the same answer. */
  check(): Promise<void> {
    if (this.state.at === 'ready' && existsSync(this.staged(this.state.version))) {
      // A still newer one may have come out, but this one is good to go until then.
      const ready = this.state
      return (this.busy ??= this.look(true).catch(() => this.go(ready)).finally(() => (this.busy = null)))
    }
    return (this.busy ??= this.look(false)
      .catch((e: unknown) => this.go({ at: 'failed', why: e instanceof Said ? e.message : 'Letfly could not look for a new version. It will try again later.' }))
      .finally(() => (this.busy = null)))
  }

  private async look(quietly: boolean): Promise<void> {
    const { have, arch, dir, key } = this.at
    if (!quietly) this.go({ at: 'looking' })
    const [list, sig] = await Promise.all([this.small(LIST), this.small(`${LIST}.sig`)])
    if (!signed(list, sig, key ?? KEY)) throw new Said('The newest release is not signed by Letfly, so it was left alone.')
    const found = readRelease(list.toString('utf8'))
    const kept = found && (await this.good(this.staged(found.version), found.version)) ? found.version : null
    const step = nextStep(have, found, arch, kept)
    // Older ones, and halves of something, are of no use to anyone.
    if (existsSync(dir)) for (const f of await readdir(dir)) if (f !== kept) await rm(join(dir, f), { recursive: true, force: true })
    if (step === 'nothing') return this.go({ at: 'none' })
    if (step === 'fetch') await this.fetch(found!, found!.files[arch]!)
    this.go({ at: 'ready', version: found!.version })
  }

  private async get(name: string, ms: number): Promise<Response> {
    const url = `${this.at.from}/${name}`
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), cache: 'no-store' })
    if (!r.ok || !r.body) throw new Error(`${r.status} for ${name}`)
    return r
  }
  private async small(name: string): Promise<Buffer> {
    const r = await this.get(name, 20_000)
    const parts: Uint8Array[] = []
    let n = 0
    for await (const p of r.body!) {
      if ((n += p.length) > 64 * 1024) throw new Error(`${name} is too long`)
      parts.push(p)
    }
    return Buffer.concat(parts)
  }

  private async fetch(r: Release, file: { name: string; sha256: string }): Promise<void> {
    const { dir } = this.at
    const zip = join(dir, 'coming.zip')
    const out = join(dir, 'coming')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      const got = await this.get(file.name, 30 * 60_000)
      const all = Number(got.headers.get('content-length')) || 0
      const hash = createHash('sha256')
      let n = 0
      let told = 0
      const watch = new Transform({
        transform: (chunk: Buffer, _enc, done) => {
          n += chunk.length
          hash.update(chunk)
          if (all && n / all - told >= 0.05) this.go({ at: 'fetching', version: r.version, part: Math.min(1, (told = n / all)) })
          done(n > MOST ? new Error('too long') : null, chunk)
        }
      })
      this.go({ at: 'fetching', version: r.version, part: 0 })
      await pipeline(Readable.fromWeb(got.body as never), watch, createWriteStream(zip, { mode: 0o600 }))
      if (hash.digest('hex') !== file.sha256) throw new Said('The new version did not match its signature, so it was thrown away.')
      await rm(out, { recursive: true, force: true })
      await run('/usr/bin/ditto', ['-x', '-k', zip, out])
      if (!(await this.good(join(out, `${BRAND.name}.app`), r.version))) throw new Said('The new version was damaged, so it was thrown away.')
      await rm(join(dir, r.version), { recursive: true, force: true })
      await rename(out, join(dir, r.version))
    } finally {
      await rm(zip, { force: true })
      await rm(out, { recursive: true, force: true })
    }
  }

  /** Whole, ours, and the version it says it is. */
  private async good(app: string, version: string): Promise<boolean> {
    if (!existsSync(app)) return false
    try {
      if ((await about(app, 'CFBundleIdentifier')) !== BRAND.appId || (await about(app, 'CFBundleShortVersionString')) !== version) return false
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
      return true
    } catch {
      return false
    }
  }

  /** Why this copy of the app cannot replace itself, or null when it can. */
  async stuck(): Promise<string | null> {
    const { bundle } = this.at
    if (!bundle?.endsWith('.app')) return 'This copy was built from source, so it does not update itself.'
    if (bundle.includes('/AppTranslocation/') || (await access(dirname(bundle), constants.W_OK).then(() => false, () => true))) return `${BRAND.name} cannot change the folder it is in. Run the install line again to update.`
    return null
  }

  /**
   * Put the new app in place of the old one. It is copied beside it first, and then the two
   * change names in one step, so at every moment there is one whole app under the usual name.
   */
  async install(): Promise<void> {
    if (this.state.at !== 'ready') throw new Said('There is no update to install.')
    const { version } = this.state
    const why = await this.stuck()
    if (why) throw new Said(why)
    const bundle = this.at.bundle!
    const next = join(dirname(bundle), `.${BRAND.name}.${version}.${process.pid}.app`)
    try {
      await run('/bin/cp', ['-Rc', this.staged(version), next]).catch(() => run('/usr/bin/ditto', [this.staged(version), next]))
      if (!(await this.good(next, version))) throw new Said('The new version was damaged on the way, so the old one was kept.')
      await swap(next, bundle)
    } catch (e) {
      await rm(next, { recursive: true, force: true })
      throw e instanceof Said ? e : new Said('The update could not be put in place, so the old version was kept.')
    }
    // What is there now is the old app, and it is the one running. The new one clears it away when it starts.
  }

  /** Remove what an update left beside the app, once nothing uses it any more. */
  async tidy(): Promise<void> {
    const { bundle, dir, have } = this.at
    await rm(join(dir, have), { recursive: true, force: true })
    if (!bundle?.endsWith('.app')) return
    const place = dirname(bundle)
    const ours = new RegExp(`^\\.${BRAND.name}\\.\\d+\\.\\d+\\.\\d+\\.(\\d+)\\.app$`)
    for (const f of await readdir(place).catch(() => [])) {
      const pid = Number(ours.exec(f)?.[1])
      if (!pid || alive(pid)) continue
      if ((await about(join(place, f), 'CFBundleIdentifier').catch(() => '')) === BRAND.appId) await rm(join(place, f), { recursive: true, force: true })
    }
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return pid !== process.pid
  } catch {
    return false
  }
}

/** Two folders trade names, all at once or not at all. macOS can do this, but Node has no word for it. */
export async function swap(a: string, b: string): Promise<void> {
  const script = 'function run(a) { ObjC.bindFunction("renamex_np", ["int", ["char*", "char*", "unsigned int"]]); return $.renamex_np(a[0], a[1], 2) }'
  if ((await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, a, b]).catch(() => '')) === '0') return
  // Some disks cannot. Then it takes two steps, and the first is taken back if the second fails.
  const aside = join(dirname(b), `.${basename(b)}.aside`)
  await rename(b, aside)
  try {
    await rename(a, b)
  } catch (e) {
    await rename(aside, b)
    throw e
  }
  await rename(aside, a)
}
