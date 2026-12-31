import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, screen, shell, systemPreferences } from 'electron'
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BRAND } from '../brand'
import type { AppEvent, Draft } from '../core/bridge'
import type { Command } from '../core/keys'
import { folderName, rootOf } from '../core/names'
import { Restarts } from '../core/steady'
import { describe } from '../core/trouble'
import { queue } from '../core/turns'
import type { CreateOptions, Resume, TermInfo, ToHost } from '../core/protocol'
import { MIN_HEIGHT, MIN_WIDTH, readState, leftLine, nothingLeft, restartedLine, switchedLine, type AppState, type Left, type SavedTerm } from '../core/state'
import { isInside, type Agreed } from '../core/envs'
import { keptFlags } from '../core/flags'
import { nextDate, dateOf } from '../core/day'
import { agreement, readWorkspace, safeVars, type Workspace } from '../core/workspace'
import { list, make, openOutside, Watch } from './files'
import { allow, declareScheme, readDoc, saveDoc, serveFiles } from './docs'
import { letters } from './git'
import { envFor, info, saveWorkspace, varsFrom, type FolderInfo } from './folders'
import { Hosts, sourceOf } from './hosts'
import { buildMenu } from './menu'
import { Store } from './store'
import { Updater } from './update'
import { readTrace } from './trace'

const TEST = !!process.env.LETFLY_TEST
/** Taken out of the code of a release, so nothing outside the app can say which key to trust. */
declare const __RELEASE__: boolean
const TESTABLE = !__RELEASE__
if (process.env.LETFLY_DATA) app.setPath('userData', process.env.LETFLY_DATA)
app.setName(BRAND.name)
declareScheme()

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
const source = sourceOf(app.getAppPath(), process.execPath, app.isPackaged, app.getVersion())
const hosts = new Hosts(data, source)
let win: BrowserWindow | null = null

const tell = (e: AppEvent): void => {
  if (win && !win.isDestroyed()) win.webContents.send('event', e)
}
/** Tests check what would have opened, without opening it on someone's screen. */
const opened: string[] = []
if (TEST) Object.assign(globalThis, { letflyOpened: opened })

/** Files agents wrote that nobody has opened since. True for ones they made. */
const touched = new Map<string, boolean>()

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
  } else if (m.t === 'touched') {
    for (const f of m.files) touched.set(f.path, f.made)
    tell({ t: 'touched', files: Object.fromEntries(touched) })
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
  h.send({ t: 'about', roots: store.state.roots, record: store.state.settings.record })
  // It may have been unlocked while nobody was listening.
  h.send({ t: 'locked', on: !TEST && app.isReady() && powerMonitor.getSystemIdleState(60) === 'locked' })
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

function remember(id: string, patch: Partial<SavedTerm>): void {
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
      const cwd = memo.cwd ?? t.cwd
      return hosts.create({ id, cwd, resume: memo.agent, ...(await dressed(t)).how, cols: 100, rows: 30, shell: store.state.settings.shell || undefined, restore: old + restartedLine(new Date()) }).catch(() => null)
    })
  )
  return back.filter((t) => t !== null)
}

/** The open folder a path belongs to, or the path itself. That is whose environments and settings count. */
const folderOf = (cwd: string): string => rootOf(cwd, store.state.roots) ?? cwd

/** Of what a settings file says now, only the names it had when someone said yes to it. */
function permitted(folder: string, file: string, all: Record<string, string>): { vars: Record<string, string>; left: Left } {
  const { vars, left } = safeVars(all)
  const known = store.state.agreed[folder]?.files?.[file] ?? []
  return { vars: Object.fromEntries(Object.entries(vars).filter(([k]) => known.includes(k))), left: { never: left, fresh: Object.keys(vars).filter((k) => !known.includes(k)) } }
}
/** Someone picked this file, or saw the names in it and said yes. */
async function yesTo(folder: string, file: string, names?: string[]): Promise<void> {
  agree(folder, { files: { ...store.state.agreed[folder]?.files, [file]: names ?? Object.keys(safeVars(await varsFrom(folder, file)).vars) } })
}

type Tools = Pick<SavedTerm, 'env' | 'envAt' | 'file' | 'fileAt'>
/**
 * Environment and settings for a new shell, from names to the real thing. Each is looked up in
 * the folder it was picked for. A terminal may have moved since, to a folder with a .venv of its
 * own that nobody said yes to.
 */
async function dressed({ env, envAt, file, fileAt }: Tools): Promise<{ how: Pick<CreateOptions, 'env' | 'settingsFile' | 'vars'>; left: Left; tools: Tools }> {
  const e = env && env !== 'login' && envAt ? await envFor(envAt, home, env) : null
  const { vars, left } = file && fileAt ? permitted(fileAt, file, await varsFrom(fileAt, file)) : { vars: {}, left: nothingLeft }
  const found = e && e.id !== 'login'
  return {
    how: { ...(found ? { env: { ...e, at: envAt! } } : {}), ...(file && fileAt ? { settingsFile: file, vars } : {}) },
    left,
    tools: { ...(found ? { env: e.id, envAt: envAt! } : {}), ...(file && fileAt ? { file, fileAt } : {}) }
  }
}

/** What the host noted about a terminal, which may be newer than what we knew. */
function readMemo(file: string): { cwd?: string; agent?: Resume } {
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')) as { cwd?: unknown; agent?: { session?: unknown; title?: unknown; cwd?: unknown } | null }
    return {
      ...(typeof m.cwd === 'string' && existsSync(m.cwd) ? { cwd: m.cwd } : {}),
      ...(typeof m.agent?.session === 'string' ? { agent: { session: m.agent.session, title: typeof m.agent.title === 'string' ? m.agent.title : null, ...(typeof m.agent.cwd === 'string' && existsSync(m.agent.cwd) ? { cwd: m.agent.cwd } : {}) } } : {})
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
  const unheard = silent.map((id): TermInfo => ({ id, pid: 0, shell: store.state.terms[id]!.shell, cwd: store.state.terms[id]!.cwd, title: '', running: null, last: null, lastCode: null, cols: 100, rows: 30, createdAt: 0, alt: false, ready: false, agent: null, rang: null, resume: null, env: null, settingsFile: null }))
  return { state: store.state, terms: [...hosts.terms, ...unheard], silent, home, shells: shells(), test: TEST, drafts: Object.fromEntries(drafts), quitting, version: app.getVersion(), update: updater.state }
})
ipcMain.on('save', (_e, patch: Partial<AppState>) => {
  // Read it the way a file would be read, so a mistake in the interface cannot be saved.
  const clean = readState({ ...store.state, ...patch })
  store.set({ roots: clean.roots, open: clean.open, side: clean.side, desk: clean.desk, settings: clean.settings, tabs: clean.tabs, tab: clean.tab, terms: { ...clean.terms } })
  if (patch.settings) count()
  if (patch.roots || patch.settings) hosts.each((h) => h.send({ t: 'about', roots: store.state.roots, record: store.state.settings.record }))
})
/** Why a terminal cannot be started again now, or null when it can. */
function busyWith(t: TermInfo): string | null {
  if (t.agent ? ['work', 'ask'].includes(t.agent.st) : t.running) return 'It is busy. You can change this when it comes back.'
  return t.agent?.behind ? 'Something Claude started here is still running, and would be stopped.' : null
}
const looksAt = (folder: string): Promise<FolderInfo> => info(folder, home, store.state.agreed[folder])

ipcMain.handle('create', async (_e, o: { id: string; cwd: string; claude?: string; run?: string; task?: string; env?: string; file?: string | null; like?: string; from?: string | null }) => {
  const folder = folderOf(o.cwd)
  const like = o.like ? store.state.terms[o.like] : undefined
  // Unless someone chose, a new terminal gets what its folder usually uses.
  const f = !like && (o.env === undefined || o.file === undefined) ? await looksAt(folder) : null
  const file = o.file === undefined ? (f?.asks ? null : f?.workspace.settingsFile) : o.file
  if (o.file) await yesTo(folder, o.file)
  const { how, left, tools } = await dressed(like ?? { env: o.env ?? f!.usual.id, envAt: folder, ...(file ? { file, fileAt: folder } : {}) })
  const made = await hosts.create({ id: o.id, cwd: o.cwd, claude: o.claude, launch: o.run, from: o.from, cols: 100, rows: 30, shell: store.state.settings.shell || undefined, ...how, restore: leftLine(how.settingsFile ?? '', left) || undefined })
  remember(made.id, { cwd: made.cwd, shell: made.shell, ...(o.task ? { task: o.task } : {}), ...tools })
  return made
})

/** Start a terminal again in another environment, with its text above and its Claude conversation picked up. */
ipcMain.handle('switch', async (_e, id: string, next: string, to: { env?: string; file?: string | null }) => {
  const t = hosts.terms.find((x) => x.id === id)
  const host = hosts.of(id)
  if (!t || !host) throw new Error('That terminal is gone.')
  const busy = busyWith(t)
  if (busy) throw new Error(busy)
  const a = t.agent
  const was = store.state.terms[id]
  const folder = folderOf(t.cwd)
  if (to.file) await yesTo(folder, to.file)
  const { how, left, tools } = await dressed({
    ...(to.env === undefined ? { env: was?.env, envAt: was?.envAt } : { env: to.env, envAt: folder }),
    ...(to.file === undefined ? { file: was?.file, fileAt: was?.fileAt } : to.file ? { file: to.file, fileAt: folder } : {})
  })
  const old = await host.words(id)
  const { args, lost } = a ? keptFlags(t.running) : { args: [], lost: false }
  // A conversation can only be picked up in the folder it was started in, which may not be where the shell was.
  const cwd = a?.cwd && existsSync(a.cwd) ? a.cwd : t.cwd
  const same = shells().find((p) => p.endsWith(`/${t.shell}`)) ?? store.state.settings.shell
  const made = await hosts.create({ id: next, cwd, cols: t.cols, rows: t.rows, shell: same || undefined, ...how, restore: old + switchedLine(how.env?.label ?? 'the login shell', how.settingsFile ?? null, left, lost), ...(a ? { carryOn: { session: (a.asked || a.old) && !a.approx ? a.session : null, args } } : {}) })
  remember(next, { cwd: made.cwd, shell: made.shell, ...(was?.task ? { task: was.task } : {}), ...tools })
  // Picking a folder's own programs once is a yes to using them there.
  if (to.env && how.env && isInside(how.env)) agree(folder, { env: how.env.id, label: how.env.label, over: (await looksAt(folder)).workspace.environment ?? '' })
  return made
})
function agree(folder: string, what: Agreed): void {
  store.set({ agreed: { ...store.state.agreed, [folder]: { ...store.state.agreed[folder], ...what } } })
}

/** The names in the settings file that a folder’s own settings point at. */
const namesOf = (i: FolderInfo): string[] => (i.workspace.settingsFile && i.vars[i.workspace.settingsFile]?.names) || []
ipcMain.handle('folder', (_e, path: string) => looksAt(folderOf(path)))
/** Someone saw the exact commands and said yes. It covers these and no others. */
ipcMain.handle('agree', async (_e, folder: string, seen: Workspace, names: string[]) => {
  const now = await looksAt(folder)
  if (agreement(now.workspace, namesOf(now)) !== agreement(seen, names)) throw new Error('The folder’s settings changed while you were reading them. Have another look.')
  agree(folder, { start: agreement(seen, names) })
  if (seen.settingsFile) await yesTo(folder, seen.settingsFile, names)
  return looksAt(folder)
})
/** Not now. The same settings are not brought up again, until you ask. */
ipcMain.on('decline', (_e, folder: string, seen: Workspace, names: string[]) => agree(folder, { no: agreement(seen, names) }))
ipcMain.handle('save-workspace', async (_e, folder: string, w: Workspace) => {
  const plain = readWorkspace(JSON.stringify({ environment: w.environment, settings_file: w.settingsFile, open_with_folder: w.start }))
  await saveWorkspace(folder, plain)
  // You wrote it, so you have agreed to it, and it takes over from anything picked before.
  const names = namesOf(await looksAt(folder))
  store.set({ agreed: { ...store.state.agreed, [folder]: { start: agreement(plain, names), files: store.state.agreed[folder]?.files ?? {} } } })
  if (plain.settingsFile) await yesTo(folder, plain.settingsFile, names)
  return looksAt(folder)
})

ipcMain.handle('read-doc', async (_e, path: string, looking: boolean) => {
  const doc = await readDoc(path)
  if (doc) {
    await allow(path, ['html', 'markdown'].includes(doc.kind) ? (rootOf(path, store.state.roots) ?? dirname(path)) : null)
    // Read again by itself in another tab is not the same as someone looking.
    if (looking && touched.delete(path)) {
      hosts.each((h) => h.send({ t: 'looked', path }))
      tell({ t: 'touched', files: Object.fromEntries(touched) })
    }
  }
  return doc
})
ipcMain.handle('save-doc', (_e, path: string, text: string, tag: string | null) => saveDoc(path, text, tag))
/** What you have typed and not saved, by file. In memory only, since it may be a password. It outlives the window, but not the app. */
const drafts = new Map<string, Draft>()
ipcMain.on('draft', (_e, path: string, d: Draft | null) => void (d ? drafts.set(path, d) : drafts.delete(path)))
ipcMain.on('quit-later', () => {
  quitting = false
  restarting = false
})
ipcMain.on('quit-now', () => {
  drafts.clear()
  if (restarting) void restartToUpdate()
  else app.quit()
})

// ------------------------------------------------------------------ new versions

const updater = new Updater(
  {
    // Tests have releases of their own, signed with a key of their own.
    from: (TESTABLE && TEST && process.env.LETFLY_UPDATES) || `https://github.com/${BRAND.repo}/releases/latest/download`,
    ...(TESTABLE && TEST && process.env.LETFLY_UPDATES_KEY ? { key: process.env.LETFLY_UPDATES_KEY } : {}),
    arch: process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64',
    have: app.getVersion(),
    bundle: source.bundle,
    dir: join(data, 'updates')
  },
  (update) => tell({ t: 'update', update })
)
/** Now and then, without a word unless there is something new. */
async function lookForUpdate(): Promise<void> {
  if (store.state.settings.updates && !(await updater.stuck())) await updater.check()
}
ipcMain.handle('check-update', async () => {
  const why = await updater.stuck()
  if (why) return { at: 'failed', why }
  await updater.check()
  return updater.state
})
/** Someone chose to restart, and may first have to say what happens to unsaved words. */
let restarting = false
async function restartToUpdate(): Promise<void> {
  if (drafts.size) {
    restarting = true
    app.quit()
    return
  }
  restarting = false
  try {
    await updater.install()
  } catch (e) {
    return tell({ t: 'say', text: e instanceof Error ? e.message : 'The update did not work.' })
  }
  if (!process.env.LETFLY_TEST_STAY) app.relaunch()
  app.quit()
}
ipcMain.on('restart-to-update', () => void restartToUpdate())
ipcMain.handle('letters', (_e, roots: string[]) => letters(roots))

/** The record of one day, and of the week before it for whatever was still going on at midnight. */
ipcMain.handle('day', async (_e, date: string) => {
  const dir = join(data, 'record')
  const days = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort() : []
  const read = async (d: string): Promise<string> => (days.includes(d) ? readFile(join(dir, `${d}.jsonl`), 'utf8') : '')
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return null
  return { text: await read(date), before: (await Promise.all(Array.from({ length: 7 }, (_, i) => read(nextDate(date, i - 7))))).join(''), first: days[0] ?? dateOf(Date.now()) }
})
ipcMain.on('show-record', (_e, date: string) => {
  const f = join(data, 'record', `${date}.jsonl`)
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !existsSync(f)) return
  if (TEST) opened.push(f)
  else shell.showItemInFolder(f)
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
  // The interface never navigates anywhere and never opens windows of its own. Neither does a page shown inside it.
  win.webContents.on('will-frame-navigate', (e) => {
    // Only the app decides what is shown. A link inside a page goes nowhere. The page's own policy lets it get
    // this far, so that it can be stopped here and stay on screen. Anything that got past would find no network.
    if (!e.isMainFrame && !(e.url.startsWith('lf://') && (!e.initiator || e.initiator === win?.webContents.mainFrame))) e.preventDefault()
  })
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
/** Someone wants to quit with words that are not saved. Ask, in the window, which may have to be opened first. */
let quitting = false
app.on('before-quit', (e) => {
  if (drafts.size) {
    e.preventDefault()
    quitting = true
    if (win) {
      win.show()
      tell({ t: 'quitting' })
    } else openWindow()
    return
  }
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
  }, () => void quitAll(), () => {
    const ask = (): void => tell({ t: 'look-for-update' })
    if (win) return ask()
    openWindow()
    win!.webContents.once('did-finish-load', ask)
  }, (page) => void (TEST ? opened.push(page) : shell.openExternal(`https://github.com/${BRAND.repo}${page}`))))
  app.setAboutPanelOptions({ applicationName: BRAND.name, applicationVersion: app.getVersion(), version: '', copyright: 'Free and open source, under the MIT license.\nWorks with Claude Code. Not made by or connected to Anthropic.', website: `https://github.com/${BRAND.repo}` })
  serveFiles(app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL)
  for (const [event, on] of [['lock-screen', true], ['unlock-screen', false]] as const) powerMonitor.on(event as 'lock-screen', () => hosts.each((h) => h.send({ t: 'locked', on })))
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
  if (!app.isPackaged || (TEST && !process.env.LETFLY_UPDATES)) return
  setTimeout(() => (void updater.tidy(), void lookForUpdate()), TEST ? 500 : 10_000)
  setInterval(() => void lookForUpdate(), 24 * 3_600_000)
})
