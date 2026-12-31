import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, screen, shell, systemPreferences } from 'electron'
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BRAND } from '../brand'
import type { AppEvent } from '../core/bridge'
import type { Command } from '../core/keys'
import { folderName } from '../core/names'
import { Restarts } from '../core/steady'
import { describe } from '../core/trouble'
import { queue } from '../core/turns'
import type { Resume, TermInfo, ToHost } from '../core/protocol'
import { MIN_HEIGHT, MIN_WIDTH, readState, restartedLine, type AppState } from '../core/state'
import { list, make, openOutside, Watch } from './files'
import { Hosts, sourceOf } from './hosts'
import { buildMenu } from './menu'
import { Store } from './store'
import { readTrace } from './trace'

const TEST = !!process.env.LETFLY_TEST
if (process.env.LETFLY_DATA) app.setPath('userData', process.env.LETFLY_DATA)
app.setName(BRAND.name)

/**
 * A mistake of ours should never put up an error box, or stop you from quitting.
 * It is noted in a file on this Mac: where in our code it happened, and nothing else.
 */
function trouble(e: unknown): void {
  const what = describe(e)
  if (!what) return
  try {
    appendFileSync(join(app.getPath('userData'), 'errors.log'), `${new Date().toISOString()} ${app.getVersion()} ${what}\n`, { mode: 0o600 })
  } catch {}
}
process.on('uncaughtException', trouble)
process.on('unhandledRejection', trouble)

// A second launch brings the first one forward.
if (!app.requestSingleInstanceLock()) app.exit(0)

const home = process.env.HOME || homedir()
const data = app.getPath('userData')
const store = new Store(data)
const hosts = new Hosts(data, sourceOf(app.getAppPath(), process.execPath, app.isPackaged, app.getVersion()))
let win: BrowserWindow | null = null

const tell = (e: AppEvent): void => {
  if (win && !win.isDestroyed()) win.webContents.send('event', e)
}
/** Tests check what would have opened, without opening it on someone's screen. */
const opened: string[] = []
if (TEST) Object.assign(globalThis, { letflyOpened: opened })

const watcher = new Watch((dir) => tell({ t: 'files', dir }))

hosts.onData = (id, bytes) => {
  if (win && !win.isDestroyed()) win.webContents.send('data', id, bytes)
}
hosts.onMessage = (m) => {
  if (m.t === 'info') {
    if (m.patch.cwd !== undefined) remember(m.id, { cwd: m.patch.cwd })
    tell(m)
    if ('agent' in m.patch || 'rang' in m.patch) count()
  } else if (m.t === 'exit') {
    forget([m.id])
    tell(m)
    count()
  } else if (m.t === 'news') {
    if (m.news === 'ask') notify(m.id)
  } else if (m.t === 'snapshot' || m.t === 'bell') tell(m)
}

/** How many terminals are new, on the Dock icon. */
function count(): void {
  const n = store.state.settings.badge ? queue(hosts.terms).length : 0
  app.dock?.setBadge(n ? String(n) : '')
}

const notices = new Set<Notification>()

/** Only for a terminal that needs you, and only when you are somewhere else. */
function notify(id: string): void {
  const t = hosts.terms.find((x) => x.id === id)
  if (!t || !store.state.settings.notify || (win?.isFocused() && !TEST)) return
  const title = `${folderName(t.cwd, home)} needs you`
  const body = t.agent?.why ?? ''
  if (TEST) return void opened.push(`note: ${title}. ${body}`)
  const n = new Notification({ title, body })
  // Kept until it is gone, or a late click would find nothing listening.
  notices.add(n)
  n.on('close', () => notices.delete(n))
  n.on('click', () => {
    openWindow()
    app.focus({ steal: true })
    tell({ t: 'show', id })
  })
  n.show()
}

hosts.onJoin = (h) => {
  if (colors) h.send({ t: 'theme', ...colors })
}
hosts.onBack = (terms) => tell({ t: 'again', terms, restarted: false })
/** A host died. Its shells are gone, but their folders and last words are not. */
const restarts = new Restarts()
hosts.onSilent = (ids, on) => {
  if (ids.length) tell({ t: 'silent', ids, on })
}
hosts.onLost = (ids) => {
  void (restarts.allow(Date.now()) ? bringBack(ids) : Promise.resolve([])).then((terms) => {
    if (terms.length) tell({ t: 'again', terms, restarted: true })
    const rest = ids.filter((id) => !terms.some((t) => t.id === id))
    if (rest.length) tell({ t: 'lost', ids: rest })
  })
}

function remember(id: string, patch: { cwd?: string; shell?: string; task?: string }): void {
  const old = store.state.terms[id] ?? { cwd: home, shell: '' }
  store.set({ terms: { ...store.state.terms, [id]: { ...old, ...patch } } })
}
function forget(ids: string[]): void {
  const terms = { ...store.state.terms }
  for (const id of ids) delete terms[id]
  store.set({ terms })
}

const shells = (): string[] => {
  try {
    return readFileSync('/etc/shells', 'utf8').split('\n').filter((l) => l.startsWith('/') && /\/(zsh|bash|fish)$/.test(l) && existsSync(l))
  } catch {
    return ['/bin/zsh']
  }
}

/**
 * Terminals that should be open but have no shell any more, because the Mac
 * restarted or a host died, come back in their folders with their old text above.
 * One that cannot start now is still remembered, and is tried again next time.
 */
async function bringBack(only?: string[]): Promise<TermInfo[]> {
  // One held by a host that has not answered yet may be alive. Two shells for one terminal would be worse than waiting.
  const live = new Set([...hosts.terms.map((t) => t.id), ...hosts.waiting()])
  const missing = Object.entries(store.state.terms).filter(([id]) => !live.has(id) && (!only || only.includes(id)))
  const back = await Promise.all(
    missing.map(async ([id, t]) => {
      const file = join(data, 'screens', `${id}.txt`)
      const old = existsSync(file) ? readFileSync(file, 'utf8') : ''
      const memo = readMemo(join(data, 'screens', `${id}.json`))
      return hosts.create({ id, cwd: memo.cwd ?? t.cwd, resume: memo.agent, cols: 100, rows: 30, shell: store.state.settings.shell || undefined, restore: old + restartedLine(new Date()) }).catch(() => null)
    })
  )
  return back.filter((t) => t !== null)
}

/** What the host noted about a terminal, which may be newer than what we knew. */
function readMemo(file: string): { cwd?: string; agent?: Resume } {
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')) as { cwd?: unknown; agent?: { session?: unknown; title?: unknown } | null }
    return {
      ...(typeof m.cwd === 'string' && existsSync(m.cwd) ? { cwd: m.cwd } : {}),
      ...(typeof m.agent?.session === 'string' ? { agent: { session: m.agent.session, title: typeof m.agent.title === 'string' ? m.agent.title : null } } : {})
    }
  } catch {
    return {}
  }
}

/** Saved text of terminals nobody remembers any more. */
function forgetOldText(): void {
  const dir = join(data, 'screens')
  if (!existsSync(dir)) return
  for (const f of readdirSync(dir)) if (!store.state.terms[f.replace(/\.(txt|json).*$/, '')]) rmSync(join(dir, f), { force: true })
}

// ------------------------------------------------------------------ what the interface may ask

ipcMain.handle('start', async () => {
  for (const t of hosts.terms) if (!store.state.terms[t.id]) remember(t.id, { cwd: t.cwd, shell: t.shell })
  const silent = hosts.waiting().filter((id) => store.state.terms[id])
  const unheard = silent.map((id): TermInfo => ({ id, pid: 0, shell: store.state.terms[id]!.shell, cwd: store.state.terms[id]!.cwd, title: '', running: null, last: null, lastCode: null, cols: 100, rows: 30, createdAt: 0, alt: false, ready: false, agent: null, rang: null, resume: null }))
  return { state: store.state, terms: [...hosts.terms, ...unheard], silent, home, shells: shells(), test: TEST }
})
ipcMain.on('save', (_e, patch: Partial<AppState>) => {
  // Read it the way a file would be read, so a mistake in the interface cannot be saved.
  const clean = readState({ ...store.state, ...patch })
  store.set({ roots: clean.roots, open: clean.open, side: clean.side, desk: clean.desk, settings: clean.settings, terms: { ...clean.terms } })
  if (patch.settings) count()
})
ipcMain.handle('create', async (_e, o: { id: string; cwd: string; claude?: string; task?: string }) => {
  const info = await hosts.create({ id: o.id, cwd: o.cwd, claude: o.claude, cols: 100, rows: 30, shell: store.state.settings.shell || undefined })
  remember(info.id, { cwd: info.cwd, shell: info.shell, ...(o.task ? { task: o.task } : {}) })
  return info
})
ipcMain.on('host', (_e, m: Extract<ToHost, { id: string }>) => hosts.of(m.id)?.send(m))
ipcMain.on('restart', (_e, id: string) => hosts.restart(id))
/** Seconds since anyone touched this Mac. */
ipcMain.handle('idle', () => (TEST ? 0 : powerMonitor.getSystemIdleTime()))
ipcMain.handle('trace', (_e, id: string) => {
  const t = hosts.terms.find((x) => x.id === id)
  // Only ever the file that the terminal's own session named.
  return t?.agent?.file ? readTrace(t.agent.file, t.cwd) : null
})
ipcMain.handle('commands', (_e, id: string) => hosts.of(id)?.commands(id) ?? [])
let colors: { fg: string; bg: string; cursor: string } | null = null
ipcMain.on('theme', (_e, c: { fg: string; bg: string; cursor: string }) => {
  colors = c
  hosts.each((h) => h.send({ t: 'theme', ...c }))
})
ipcMain.handle('list', (_e, dir: string) => list(dir))
ipcMain.on('watch', (_e, dirs: string[]) => watcher.set(dirs))
ipcMain.handle('make', (_e, dir: string, name: string, folder: boolean) => make(dir, name, folder))
ipcMain.on('open-outside', (_e, p: string) => void (TEST ? opened.push(p) : openOutside(p)))
ipcMain.on('open-link', (_e, url: string) => {
  if (/^(https?|mailto):/i.test(url)) void (TEST ? opened.push(url) : shell.openExternal(url))
})
ipcMain.handle('pick-folder', async () => {
  if (TEST && process.env.LETFLY_TEST_PICK) return process.env.LETFLY_TEST_PICK.split('|')
  if (!win) return []
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'multiSelections', 'createDirectory'], buttonLabel: 'Add', message: 'Add folders to your workspace' })
  return r.canceled ? [] : r.filePaths
})
ipcMain.handle('full', () => win?.isFullScreen() ?? false)

// ------------------------------------------------------------------ the window

/** Until every terminal is found, a window would show a desk with holes in it, and save it that way. */
let found = false

function openWindow(): void {
  if (!found) return
  if (win) {
    win.show()
    return
  }
  const w = store.state.window
  const seen = w.x !== undefined && w.y !== undefined && screen.getAllDisplays().some((d) => w.x! < d.bounds.x + d.bounds.width - 80 && w.x! + w.width > d.bounds.x + 80 && w.y! >= d.bounds.y - 10 && w.y! < d.bounds.y + d.bounds.height - 60)
  win = new BrowserWindow({
    width: w.width,
    height: w.height,
    ...(seen ? { x: w.x, y: w.y } : {}),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: BRAND.name,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 13, y: 14 },
    backgroundColor: '#1f1f1d',
    show: false,
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false }
  })
  if (w.full) win.setFullScreen(true)
  const note = (): void => {
    if (!win || win.isMinimized()) return
    store.set({ window: { ...win.getNormalBounds(), ...(win.isFullScreen() ? { full: true } : {}) } })
  }
  win.on('resize', note)
  win.on('move', note)
  win.on('enter-full-screen', () => (note(), tell({ t: 'full', on: true })))
  win.on('leave-full-screen', () => (note(), tell({ t: 'full', on: false })))
  win.once('ready-to-show', () => {
    if (!process.env.LETFLY_TEST_HIDE) return win?.show()
    // Tests draw for real, but not in front of whoever is using this Mac.
    win?.setOpacity(0)
    win?.setIgnoreMouseEvents(true)
    win?.showInactive()
  })
  win.on('closed', () => {
    win = null
    for (const t of hosts.terms) hosts.of(t.id)?.send({ t: 'detach', id: t.id })
    watcher.set([])
  })
  // If the interface crashes, let the programs run on, and draw it again. Not in a loop.
  let crashed = 0
  win.webContents.on('render-process-gone', () => {
    for (const t of hosts.terms) hosts.of(t.id)?.send({ t: 'detach', id: t.id })
    if (Date.now() - crashed > 5000) win?.reload()
    crashed = Date.now()
  })
  // The interface never navigates anywhere and never opens windows of its own.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev && !app.isPackaged) void win.loadURL(dev)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

async function quitAll(): Promise<void> {
  const n = hosts.terms.length
  if (n) {
    const busy = hosts.terms.filter((t) => t.running).length
    const r = await dialog.showMessageBox({
      type: 'warning',
      message: `Close ${n === 1 ? 'the terminal' : `all ${n} terminals`} and quit?`,
      detail: busy ? `${busy === 1 ? 'One is' : `${busy} are`} still running something, which will stop.` : 'They will not come back when you reopen the app.',
      buttons: ['Close and Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (r.response !== 0) return
    for (const t of hosts.terms) hosts.of(t.id)?.send({ t: 'close', id: t.id })
    for (let i = 0; i < 100 && hosts.terms.length; i++) await new Promise((ok) => setTimeout(ok, 20))
  }
  app.quit()
}

app.on('second-instance', () => {
  openWindow()
  win?.focus()
})
app.on('activate', openWindow)
if (TEST && process.env.LETFLY_TEST_EAGER) setInterval(openWindow, 5).unref()
app.on('window-all-closed', () => {
  // Like other Mac apps, closing the window is not quitting.
  if (TEST) app.quit()
})
app.on('before-quit', () => {
  store.flush()
  watcher.stop()
  hosts.disconnect()
})

if (process.env.LETFLY_TEST_HIDE) app.dock?.hide()

void app.whenReady().then(async () => {
  // Holding a key repeats it in a terminal. The accent popup would get in the way.
  systemPreferences.registerDefaults({ ApplePressAndHoldEnabled: false })
  Menu.setApplicationMenu(buildMenu((command: Command) => {
    if (!win) openWindow()
    tell({ t: 'command', command })
  }, () => void quitAll()))
  await hosts.adopt()
  // A host that is running but silent may still hold these. Two shells for one terminal would be worse than waiting.
  if (!hosts.unsure) {
    await bringBack()
    forgetOldText()
  }
  found = true
  openWindow()
  count()
  hosts.prepare()
})
