import { _electron, test as base, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { State } from '../../src/renderer/store'

const root = resolve(import.meta.dirname, '../..')
/** Set LETFLY_APP to a packaged app to run the same tests against it. */
const packaged = process.env.LETFLY_APP

/** A made-up home with a few projects, so the app has real folders to work with. */
export function makeHome(): string {
  const home = realpathSync(mkdtempSync('/tmp/lh-'))
  const put = (p: string, text = '') => {
    mkdirSync(join(home, p, '..'), { recursive: true })
    writeFileSync(join(home, p), text)
  }
  put('.zshrc', 'PS1="%1~ > "\nunsetopt PROMPT_SP\n')
  put('code/importer/importer/schedule.py', 'ZONE = "UTC"\n')
  put('code/importer/tests/test_schedule.py', 'def test(): pass\n')
  put('code/importer/.env', 'DATABASE_URL=postgres://localhost/importer\nAPI_TOKEN=sample-value-only\n')
  put('code/importer/pyproject.toml', '[project]\nname = "importer"\n')
  put('code/storefront/src/pages/pricing.tsx', 'export {}\n')
  put('code/storefront/src/styles.css', '')
  put('code/storefront/drafts/pricing-copy.html', '<h1>Pricing</h1>\n')
  put('code/storefront/notes/what-customers-ask.md', '# What customers ask\n')
  put('code/storefront/package.json', '{}\n')
  put('code/blog/_posts/hello.md', '# Hello\n')
  put('code/blog/_posts/why-i-write.md', '# Why\n')
  put('code/blog/assets/photo.jpg', '')
  put('code/blog/Gemfile', '')
  return home
}

export class App {
  electron!: ElectronApplication
  page!: Page
  readonly errors: string[] = []
  constructor(
    readonly home = makeHome(),
    readonly data = mkdtempSync('/tmp/lf-'),
    private extra: Record<string, string> = {},
    private at = packaged
  ) {
    if (home === homedir()) throw new Error('a test tried to use the real home folder')
  }

  dir = (p: string): string => join(this.home, 'code', p)

  /** Start from a known state, written the way the app would have saved it. */
  save(state: Record<string, unknown>): this {
    writeFileSync(join(this.data, 'state.json'), JSON.stringify({ v: 1, ...state }))
    return this
  }

  async open(size?: { width: number; height: number }): Promise<this> {
    const env: Record<string, string> = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', USER: process.env.USER ?? 'me', LOGNAME: process.env.USER ?? 'me', TMPDIR: process.env.TMPDIR ?? '/tmp', HOME: this.home, LETFLY_DATA: this.data, LETFLY_TEST: '1', LETFLY_TEST_HIDE: '1', ...(packaged ? { LETFLY_TEST_COPIES: process.env.LETFLY_TEST_COPIES! } : {}), ...this.extra }
    this.electron = await _electron.launch({
      executablePath: this.at ? join(this.at, 'Contents/MacOS/Letfly') : (createRequire(import.meta.url)('electron') as unknown as string),
      args: this.at ? [] : [root],
      env
    })
    opened.add(this)
    this.page = await this.electron.firstWindow()
    this.page.on('pageerror', (e) => this.errors.push(e.message))
    this.page.on('console', (m) => m.type() === 'error' && this.errors.push(m.text()))
    if (size) await this.size(size.width, size.height)
    await this.page.waitForFunction(() => 'lf' in window)
    await this.page.waitForSelector('#win')
    // The test tool tells every page it has focus. Start from the truth: nobody is looking.
    await this.front(false)
    return this
  }

  async size(width: number, height: number): Promise<void> {
    await this.electron.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height])
  }

  state<T>(fn: (s: State) => T): Promise<T> {
    return this.page.evaluate(`(${fn.toString()})(window.lf.get())`) as Promise<T>
  }

  /** Columns as "a/b | c". */
  desk(): Promise<string> {
    return this.page.evaluate(() => [...document.querySelectorAll('#stage .col')].map((c) => [...c.querySelectorAll<HTMLElement>('.pane')].map((p) => p.dataset.pane).join('/')).join(' | '))
  }

  bg(): Promise<string[]> {
    return this.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-sec=bg] .row')].map((r) => r.dataset.id!))
  }

  text(id: string): Promise<string> {
    return this.page.evaluate((i) => (window as any).lf.text(i) ?? '', id)
  }

  async shell(cwd: string, on: 'desk' | 'bg' = 'desk'): Promise<string> {
    const before = new Set(await this.state((s) => Object.keys(s.terms)))
    await this.page.evaluate((c) => (window as any).lf.newTerminal({ cwd: c }), cwd)
    const id = (await this.state((s) => Object.keys(s.terms))).find((x) => !before.has(x))!
    await expect.poll(() => this.page.evaluate((i) => (window as any).lf.get().terms[i]?.ready, id)).toBe(true)
    if (on === 'bg') await this.page.evaluate((i) => (window as any).lf.toBackground(i), id)
    return id
  }

  async type(id: string, text: string): Promise<void> {
    await this.page.locator(`.pane[data-pane="${id}"] .xterm-helper-textarea`).focus()
    await this.page.keyboard.type(text)
  }

  async run(id: string, cmd: string): Promise<void> {
    await this.type(id, cmd)
    await this.page.keyboard.press('Enter')
  }

  /** Drag from one element to a point inside another, given as fractions. */
  async drag(from: string, to: string, fx = 0.5, fy = 0.5, during?: () => Promise<void>): Promise<void> {
    const a = (await this.page.locator(from).first().boundingBox())!
    const m = this.page.mouse
    await m.move(a.x + Math.min(60, a.width * 0.4), a.y + a.height / 2)
    await m.down()
    await m.move(a.x + Math.min(60, a.width * 0.4) + 8, a.y + a.height / 2 + 8, { steps: 2 })
    const b = (await this.page.locator(to).first().boundingBox())!
    await m.move(b.x + b.width * fx, b.y + b.height * fy, { steps: 6 })
    await during?.()
    await m.up()
    await this.page.waitForTimeout(40)
  }

  async quit(): Promise<void> {
    let pid = 0
    try {
      pid = this.electron.process().pid!
    } catch {
      // It has quit already.
      return
    }
    const closed = await Promise.race([this.electron.close().then(() => true, () => true), new Promise<false>((r) => setTimeout(() => r(false), 12_000))])
    if (closed) return
    // An app that will not quit is a bug. Keep what it was doing, then end it.
    const note = `test-results/hang-${pid}.txt`
    let seen = ''
    for (const cmd of [`/bin/ps -o pid,stat,etime,command -p ${pid}`, `/usr/bin/sample ${pid} 1 -mayDie`, `/bin/ps -axo pid,ppid,stat,command | grep ${pid}`]) {
      try {
        seen += `$ ${cmd}\n${execSync(cmd, { encoding: 'utf8', timeout: 15_000 })}\n`
      } catch (e) {
        seen += `$ ${cmd}\n${String(e).slice(0, 300)}\n`
      }
    }
    writeFileSync(note, seen)
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
    throw new Error(`the app did not quit. See ${note}`)
  }

  /** Put the stand-in for Claude Code on the path. */
  standIn(): this {
    mkdirSync(join(this.home, '.local/bin'), { recursive: true })
    copyFileSync(join(root, 'tests/stand-in/claude'), join(this.home, '.local/bin/claude'))
    appendFileSync(join(this.home, '.zshrc'), 'export PATH="$HOME/.local/bin:$PATH"\n')
    return this
  }

  /** Start a session with a first message, and wait until it works on it. */
  async claude(cwd: string, message: string, on: 'desk' | 'bg' = 'desk'): Promise<string> {
    const before = new Set(await this.state((s) => Object.keys(s.terms)))
    await this.page.evaluate(([c, m]) => (window as any).lf.newTerminal({ cwd: c, claude: true, message: m }), [cwd, message])
    const id = (await this.state((s) => Object.keys(s.terms))).find((x) => !before.has(x))!
    await this.page.waitForFunction((i) => (window as any).lf.get().terms[i]?.agent?.st === 'work', id)
    if (on === 'bg') await this.page.evaluate((i) => (window as any).lf.toBackground(i), id)
    return id
  }

  /** Tell the stand-in in a terminal what to do. */
  tell(id: string, ...steps: Record<string, unknown>[]): void {
    mkdirSync(join(this.home, 'ctl'), { recursive: true })
    appendFileSync(join(this.home, 'ctl', id), steps.map((s) => JSON.stringify(s) + '\n').join(''))
  }

  /** Wait until the list shows a terminal in this state. */
  is(id: string, st: string): Promise<void> {
    return expect(this.page.locator(`.row[data-id="${id}"]`)).toHaveAttribute('data-st', st)
  }

  /** The same, when the list is not the panel that is open. */
  async is2(id: string, st: string): Promise<void> {
    await this.page.waitForFunction(([i, s]) => (window as any).lf.get().terms[i!]?.agent?.st === s, [id, st])
  }

  /** Whether the window counts as being in front. In tests it never really is. */
  front(is: boolean): Promise<void> {
    return this.page.evaluate((f) => (window as any).lf.pretendFront(f), is)
  }

  opened(): Promise<string[]> {
    return this.electron.evaluate(() => [...(globalThis as any).letflyOpened])
  }

  hostPids(): number[] {
    const dir = join(this.data, 'run')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try {
        const { pid } = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { pid: number }
        process.kill(pid, 0)
        return [pid]
      } catch {
        // A host that is leaving takes its record with it, and one that died may leave it behind for a moment.
        return []
      }
    })
  }

  async end(): Promise<void> {
    opened.delete(this)
    await this.quit()
    const log = join(this.data, 'errors.log')
    if (existsSync(log)) this.errors.push(readFileSync(log, 'utf8'))
    for (const pid of this.hostPids()) {
      // Shells first, so nothing a test started is left behind.
      const kids = execSync(`/bin/ps -axo pid=,ppid= | awk '$2==${pid}{print $1}'`, { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number)
      for (const p of [...kids, pid]) {
        try {
          process.kill(p, p === pid ? 'SIGTERM' : 'SIGKILL')
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 60))
    rmSync(this.data, { recursive: true, force: true })
    rmSync(this.home, { recursive: true, force: true })
  }
}

/** Apps a test opened for itself. They are closed even when the test fails. */
const opened = new Set<App>()

export const test = base.extend<{ app: App; tidy: void }>({
  tidy: [
    async ({}, use) => {
      await use()
      for (const a of opened) {
        await a.end()
        expect(a.errors, 'errors in a second copy').toEqual([])
      }
    },
    { auto: true }
  ],
  app: async ({}, use) => {
    const app = new App()
    await use(app)
    await app.end()
    expect(app.errors, 'errors in the window').toEqual([])
  }
})
export { expect }
