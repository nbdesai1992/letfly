import { useSyncExternalStore } from 'react'
import type { AppEvent, Bridge } from '../core/bridge'
import type { FolderInfo } from '../main/folders'
import { agreement, type Workspace } from '../core/workspace'
import type { Update } from '../core/update'
import { inWords } from '../core/say'
import * as D from '../core/desk'
import type { Command } from '../core/keys'
import { cut } from '../core/names'
import type { TermInfo } from '../core/protocol'
import { FONT_MAX, FONT_MIN, freshState, type Settings } from '../core/state'
import { baseName, join, parent, type Entry } from '../core/tree'
import { nextUp, type Turn } from '../core/turns'

declare global {
  interface Window {
    letfly: Bridge
  }
}
export const app = window.letfly

export interface Term extends TermInfo {
  /** What it was started for, when that is known. */
  task?: string
  /** When the current command began. */
  since: number
}

export type Sheet =
  | { kind: 'new'; cwd: string }
  | { kind: 'settings' }
  | { kind: 'close'; id: string }
  | { kind: 'restart'; id: string }
  | { kind: 'approx' }
  | { kind: 'folder'; path: string }
  /** The folder's settings want to run something, or use programs of its own. */
  | { kind: 'ask'; path: string; info: FolderInfo; run: boolean }
  | { kind: 'unsaved'; path: string; stay?: boolean }
  | { kind: 'quit'; files: string[] }
  | { kind: 'link'; shown: string; url: string; host: string }
  | { kind: 'tidy'; ids: string[] }

export interface Menu {
  x: number
  y: number
  on: { kind: 'folder'; path: string; root: boolean } | { kind: 'file'; path: string } | { kind: 'term'; id: string } | { kind: 'env'; id: string; folder: FolderInfo } | { kind: 'empty' }
}

export interface Drag {
  id: string
  x: number
  y: number
  to: { kind: 'pane'; target: string; edge: D.Edge } | { kind: 'bg'; before: string | null; after: string | null } | { kind: 'desk' } | { kind: 'first' } | null
}

export interface State {
  ready: boolean
  home: string
  shells: string[]
  roots: string[]
  open: string[]
  side: 'terms' | 'ex' | null
  /** What the middle shows. The app always opens on the terminals. */
  view: 'term' | 'files' | 'day'
  /** Files and terminals side by side. */
  beside: boolean
  tabs: string[]
  tab: string | null
  /** What folders offer, by path, looked up when needed. */
  folders: Record<string, FolderInfo>
  touched: Record<string, boolean>
  desk: D.Desk
  terms: Record<string, Term>
  /** Terminals whose host is not answering, each with everything else that shares it. */
  silent: Record<string, string[]>
  settings: Settings
  entries: Record<string, Entry[] | 'error'>
  /** Selected folder or file in the Explorer. */
  sel: { path: string; dir: boolean } | null
  making: { dir: string; folder: boolean; error: string | null } | null
  flash: string | null
  /** A background terminal waiting for the person to choose whose place it takes. */
  pick: string | null
  menu: Menu | null
  sheet: Sheet | null
  drag: Drag | null
  find: string | null
  /** Terminals whose summary is folded to one line. */
  fold: string[]
  /** Terminals showing their trace instead of their text. */
  traced: string[]
  /** Marked unread by hand while you were on it. It stays that way until you leave and come back. */
  held: string | null
  /** A file being dragged in from outside, over this terminal. */
  over: string | null
  full: boolean
  note: string | null
  version: string
  update: Update
  /** You will restart for the new version some other time. */
  later: boolean
  now: number
}

const f = freshState()
let state: State = {
  ready: false, home: '', shells: [], roots: f.roots, open: f.open, side: f.side, view: 'term', beside: false, tabs: [], tab: null, folders: {}, touched: {}, desk: f.desk, terms: {}, silent: {}, settings: f.settings, entries: {},
  sel: null, making: null, flash: null, pick: null, menu: null, sheet: null, drag: null, find: null, fold: [], traced: [], held: null, over: null, full: false, note: null, version: '', update: { at: 'none' }, later: false, now: Date.now()
}
const subs = new Set<() => void>()

export const get = (): State => state

export function set(patch: Partial<State>): void {
  const was = state
  state = { ...state, ...patch }
  const saved: Record<string, unknown> = {}
  for (const k of ['roots', 'open', 'side', 'desk', 'settings', 'tabs', 'tab'] as const) if (was[k] !== state[k]) saved[k] = state[k]
  if (state.ready && Object.keys(saved).length) app.save(saved)
  if (was.desk !== state.desk || was.ready !== state.ready || was.view !== state.view || was.beside !== state.beside) for (const fn of deskSubs) fn()
  for (const fn of subs) fn()
}

const deskSubs = new Set<() => void>()
/** Runs after the desk changes and before anything is drawn. */
export const onDesk = (fn: () => void): void => void deskSubs.add(fn)

export const subscribe = (fn: () => void): void => void subs.add(fn)

export function use<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(
    (fn) => (subs.add(fn), () => subs.delete(fn)),
    () => pick(state)
  )
}

const desk = (d: D.Desk): void => set({ desk: d })
export const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

// ------------------------------------------------------------------ motion

const rect = (sel: string): DOMRect | null => {
  const e = document.querySelector<HTMLElement>(sel)
  return e && e.offsetParent !== null ? e.getBoundingClientRect() : null
}
const P = (id: string): string => `.pane[data-pane="${CSS.escape(id)}"]`
const R = (id: string): string => `.row[data-id="${CSS.escape(id)}"]`

/** A box that travels from one place to another, so it is clear where a terminal went. */
function fly(from: DOMRect | null, to: () => DOMRect | null): void {
  if (!from || reduced()) return
  requestAnimationFrame(() => {
    const b = to()
    if (!b) return
    const box = document.createElement('div')
    box.className = 'fly'
    Object.assign(box.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` })
    document.body.append(box)
    box.animate([{ transform: 'none' }, { transform: `translate(${b.left - from.left}px,${b.top - from.top}px) scale(${b.width / from.width},${b.height / from.height})` }], { duration: 220, easing: 'cubic-bezier(.3,0,.1,1)' }).onfinish = () => box.remove()
  })
}

// ------------------------------------------------------------------ terminals

let serial = 0
const newId = (): string => `t${Date.now().toString(36)}${(serial++).toString(36)}`

/** The terminals are on screen, alone or beside a file. */
export const showsTerms = (s: State): boolean => s.view === 'term' || (s.view === 'files' && s.beside)

export function look(id: string): void {
  // One in the background opens over whatever is there. One on the desk needs the desk.
  const view = D.onDesk(state.desk, id) && !showsTerms(state) ? 'term' : state.view
  set({ desk: D.look(state.desk, id), pick: null, view })
}

export function toBackground(id: string, at = 0): void {
  const from = rect(P(id))
  set({ desk: D.toBackground(state.desk, id, at), pick: null })
  app.moved(id, 'sent_to_background')
  fly(from, () => rect(R(id)) ?? rect('[data-rail=terms]'))
}

export function toDesk(id: string): void {
  const from = rect(P(id)) ?? rect(R(id))
  const next = D.place(state.desk, id)
  if (!next) {
    // Full. The person chooses who makes room, never the app.
    set({ pick: id, desk: { ...state.desk, peek: null }, view: showsTerms(state) ? state.view : 'term' })
    return
  }
  set({ desk: next, pick: null, view: showsTerms(state) ? state.view : 'term' })
  app.moved(id, 'put_on_desk')
  fly(from, () => rect(P(id)))
}

export function swapIn(id: string, target: string): void {
  set({ desk: D.swapIn(state.desk, id, target), pick: null })
  app.moved(id, 'put_on_desk')
  app.moved(target, 'sent_to_background')
}

export interface Start {
  cwd: string
  /** Gets the same tools as this terminal. */
  like?: string
  claude?: boolean
  message?: string
  /** A command to start with, from the folder's settings. */
  run?: string
  env?: string
  file?: string | null
  near?: string | null
  from?: string
}

export async function newTerminal(o: Start): Promise<string | null> {
  const id = newId()
  const from = o.from ? rect(o.from) : null
  // Only ever seen right after an update, when macOS checks the new version.
  const slow = window.setTimeout(() => say('Getting ready. macOS checks a new version the first time it runs.'), 700)
  try {
    const task = o.message?.trim() ? cut(o.message, 40) : undefined
    const info = await app.create({ id, cwd: o.cwd, ...(o.claude ? { claude: o.message ?? '' } : {}), ...(o.run ? { run: o.run } : {}), ...(task ? { task } : {}), ...(o.env !== undefined ? { env: o.env } : {}), ...(o.file !== undefined ? { file: o.file } : {}), ...(o.like ? { like: o.like } : {}), from: D.current(state.desk) })
    set({ terms: { ...state.terms, [id]: { ...info, since: Date.now(), ...(task ? { task } : {}) } } })
    const placed = D.place(state.desk, id, o.near ?? state.desk.focus)
    // A full desk is left alone. The new terminal opens over it instead.
    set({ pick: null, desk: placed ? { ...placed, peek: null } : { ...state.desk, bg: [id, ...state.desk.bg], peek: id }, view: showsTerms(state) || !placed ? state.view : 'term' })
    fly(from, () => rect(P(id)))
    return id
  } catch (e) {
    say(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : 'The terminal could not start.')
    return null
  } finally {
    clearTimeout(slow)
  }
}

/** Every terminal in the order the list shows them. */
export const inOrder = (s: State): Turn[] => [...D.deskIds(s.desk), ...s.desk.bg].flatMap((id) => s.terms[id] ?? [])

export function goNext(): void {
  const to = nextUp(inOrder(state), D.current(state.desk))
  if (to) look(to)
}

const flip = (all: string[], id: string): string[] => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id])
export const toggleFold = (id: string): void => set({ fold: flip(state.fold, id) })
export function toggleTrace(id: string): void {
  if (D.onDesk(state.desk, id)) look(id)
  set({ traced: flip(state.traced, id) })
}

export function markUnread(id: string): void {
  // Only matters while you are on it.
  if (D.current(state.desk) === id) set({ held: id })
  app.mark(id, 'unread')
}

export function split(id: string): void {
  const t = state.terms[id]
  if (t && !D.isFull(state.desk)) void newTerminal({ cwd: t.cwd, near: id, like: id })
}

export function askClose(id: string): void {
  const t = state.terms[id]
  if (state.silent[id]) set({ sheet: { kind: 'restart', id } })
  // A session nobody asked anything in, or one you called done, has nothing to lose.
  else if (t?.agent ? !['ready', 'done'].includes(t.agent.st) : t?.running) set({ sheet: { kind: 'close', id } })
  else app.closeTerm(id)
}

export function tidy(): void {
  const ids = state.desk.bg.filter((id) => state.terms[id] && !state.terms[id]!.running)
  if (ids.length) set({ sheet: { kind: 'tidy', ids } })
}

function gone(ids: string[]): void {
  const terms = { ...state.terms }
  let d = state.desk
  for (const id of ids) {
    delete terms[id]
    d = D.remove(d, id)
  }
  set({ terms, desk: d, traced: state.traced.filter((x) => !ids.includes(x)), fold: state.fold.filter((x) => !ids.includes(x)), pick: state.pick && ids.includes(state.pick) ? null : state.pick, sheet: state.sheet && 'id' in state.sheet && ids.includes(state.sheet.id) ? null : state.sheet })
}

let noteTimer = 0
export function say(text: string): void {
  clearTimeout(noteTimer)
  set({ note: text })
  noteTimer = window.setTimeout(() => set({ note: null }), 6000)
}

// ------------------------------------------------------------------ Explorer

export const isOpen = (s: State, dir: string): boolean => s.open.includes(dir)

export async function load(dir: string): Promise<void> {
  const got = await app.list(dir).catch(() => 'error' as const)
  set({ entries: { ...state.entries, [dir]: got } })
}

/** Folders that are really showing: open, with every folder above them open too. */
function showing(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (!state.open.includes(dir)) return
    out.push(dir)
    const e = state.entries[dir]
    if (Array.isArray(e)) for (const x of e) if (x.dir) walk(join(dir, x.name))
  }
  if (state.side === 'ex') for (const r of state.roots) walk(r)
  // An agent may change a file that is open here, wherever it is.
  return [...new Set([...out, ...state.tabs.map(parent)])]
}
let watched = ''
export function rewatch(): void {
  const dirs = showing()
  const key = dirs.join('\n')
  if (key === watched) return
  watched = key
  app.watch(dirs)
}

export function toggle(dir: string): void {
  const open = state.open.includes(dir)
  set({ sel: { path: dir, dir: true }, open: open ? state.open.filter((d) => d !== dir) : [...state.open, dir] })
  if (!open) void load(dir).then(rewatch)
  else rewatch()
}

export async function addFolder(): Promise<void> {
  for (const p of await app.pickFolder()) {
    if (state.roots.includes(p)) {
      set({ side: 'ex', sel: { path: p, dir: true }, flash: p })
      continue
    }
    set({ side: 'ex', roots: [...state.roots, p], open: [...new Set([...state.open, p])], sel: { path: p, dir: true }, flash: p })
    await load(p)
    void openWith(p)
  }
  rewatch()
}

export async function folderInfo(path: string): Promise<FolderInfo> {
  const i = await app.folder(path)
  set({ folders: { ...state.folders, [i.path]: i } })
  return i
}

/** The names in the settings file that a folder’s own settings point at. */
export const namesIn = (i: FolderInfo): string[] => (i.workspace.settingsFile && i.vars[i.workspace.settingsFile]?.names) || []

/** Questions that wait for the sheet in front of them to close. */
let waiting: Sheet[] = []
/** What was last asked about each folder, so that closing the question is answer enough for now. */
const shown = new Map<string, string>()
function ask(path: string, info: FolderInfo, start: boolean): void {
  shown.set(path, agreement(info.workspace, namesIn(info)))
  waiting = [...waiting.filter((w) => !(w.kind === 'ask' && w.path === path)), { kind: 'ask', path, info, run: start }]
  nextQuestion()
}
function nextQuestion(): void {
  if (state.sheet || !waiting.length) return
  const [first, ...rest] = waiting
  waiting = rest
  set({ sheet: first })
}
subscribe(nextQuestion)

/** A folder was just opened. Start what its settings ask for, but only what you have said yes to. */
export async function openWith(path: string): Promise<void> {
  const i = await folderInfo(path).catch(() => null)
  if (!i || i.path !== path) return
  if (i.asks) ask(path, i, true)
  else await startAll(path, i.workspace)
}

/** Settings can change under an open folder, with a pull for instance. That is a new question, once. */
export async function checkFolders(): Promise<void> {
  for (const path of state.roots) {
    const i = await folderInfo(path).catch(() => null)
    const s = state.sheet
    if (i?.path === path && i.asks && !i.declined && shown.get(path) !== agreement(i.workspace, namesIn(i)) && !(s?.kind === 'ask' && s.path === path) && state.roots.includes(path)) ask(path, i, false)
  }
}

/** Its settings, or the question about them if that is still open. */
export async function folderSettings(path: string): Promise<void> {
  const i = await folderInfo(path).catch(() => null)
  // With nothing open there yet, a yes also starts what it asks for.
  if (i?.asks && i.path === path) set({ sheet: { kind: 'ask', path, info: i, run: !Object.values(state.terms).some((t) => t.cwd === path || t.cwd.startsWith(`${path}/`)) } })
  else set({ sheet: { kind: 'folder', path } })
}

export async function startAll(path: string, w: Workspace): Promise<void> {
  for (const s of w.start) await newTerminal(s.run === 'claude' ? { cwd: path, claude: true } : { cwd: path, run: s.run })
}

/** The same terminal, started again in another environment. */
export async function switchEnv(id: string, to: { env?: string; file?: string | null }): Promise<void> {
  const next = newId()
  try {
    const info = await app.switchEnv(id, next, to)
    const { [id]: old, ...rest } = state.terms
    const swap = (x: string): string => (x === id ? next : x)
    const d = state.desk
    set({
      terms: { ...rest, [next]: { ...info, since: Date.now(), ...(old?.task ? { task: old.task } : {}) } },
      desk: { ...d, cols: d.cols.map((c) => c.map(swap)), bg: d.bg.map(swap), focus: d.focus && swap(d.focus), peek: d.peek && swap(d.peek) }
    })
    app.closeTerm(id)
    void folderInfo(info.cwd)
  } catch (e) {
    say(plain(e, 'It could not be started again.'))
  }
}

const plain = (e: unknown, or: string): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : or)

export function removeFolder(p: string): void {
  set({ roots: state.roots.filter((r) => r !== p), open: state.open.filter((d) => d !== p && !d.startsWith(p + '/')), sel: null })
  rewatch()
}

export function startMaking(folder: boolean, dir?: string): void {
  const to = dir ?? (state.sel ? (state.sel.dir ? state.sel.path : parent(state.sel.path)) : state.roots[0])
  if (!to) return
  const was = state.open.includes(to)
  set({ side: 'ex', making: { dir: to, folder, error: null }, open: was ? state.open : [...state.open, to] })
  if (!was) void load(to).then(rewatch)
}

export async function finishMaking(name: string): Promise<void> {
  const m = state.making
  if (!m) return
  if (!name.trim()) return set({ making: null })
  try {
    const path = await app.make(m.dir, name, m.folder)
    set({ making: null, sel: { path, dir: m.folder }, flash: m.folder ? path : null })
    await load(m.dir)
    if (!m.folder) openNew(path)
    if (parent(path) !== m.dir) 
      for (let d = parent(path); d.length > m.dir.length; d = parent(d)) {
        set({ open: [...new Set([...state.open, d])] })
        await load(d)
      }
    rewatch()
  } catch (e) {
    const text = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : 'That did not work.'
    set({ making: { ...m, error: text } })
  }
}

export async function showSide(side: 'terms' | 'ex'): Promise<void> {
  set({ side: state.side === side ? null : side, making: null })
  if (state.side === 'ex') await Promise.all(state.roots.flatMap((r) => state.open.filter((d) => d === r || d.startsWith(r + '/'))).map(load))
  rewatch()
}

/** Someone asked, so they get an answer whatever it is. */
export async function lookForUpdate(): Promise<void> {
  say('Looking for a newer version.')
  const update = await app.checkUpdate().catch((): Update => ({ at: 'failed', why: 'Letfly could not look for a new version.' }))
  if (update.at === 'ready') set({ update, later: false, note: null })
  else say(inWords(update, state.version))
}

// ------------------------------------------------------------------ settings

export function setFont(size: number): void {
  set({ settings: { ...state.settings, fontSize: Math.min(FONT_MAX, Math.max(FONT_MIN, size)) } })
}

// ------------------------------------------------------------------ commands from keys and the menu

/** A new file opens ready to type in. */
let openNew: (path: string) => void = () => {}
export const onNewFile = (fn: typeof openNew): void => void (openNew = fn)

/** The Files view knows what is not saved. */
let quitting: () => void = () => {}
export const onQuit = (fn: typeof quitting): void => void (quitting = fn)
/** The Files view closes its own tabs, since it knows what is not saved. */
let closing: (path: string) => void = () => {}
export const onCloseTab = (fn: typeof closing): void => void (closing = fn)
let saving: (path: string) => void = () => {}
export const onSave = (fn: typeof saving): void => void (saving = fn)

let last = { c: '' as string, from: '', at: 0 }
export function run(c: Command, from: 'key' | 'menu', clear: (id: string) => void): void {
  // One key press can reach us from the page and from the menu. Act once. Two presses are two.
  const at = performance.now()
  if (last.c === c && last.from !== from && at - last.at < 60) return
  last = { c, from, at }
  const id = showsTerms(state) || state.desk.peek ? D.current(state.desk) : null
  switch (c) {
    case 'save': if (state.view === 'files' && state.tab) saving(state.tab); break
    case 'side': void (state.side ? showSide(state.side) : showSide('terms')); break
    case 'explorer': if (state.side !== 'ex') void showSide('ex'); break
    case 'new': set({ sheet: { kind: 'new', cwd: hereOr() } }); break
    case 'new-here': void newTerminal({ cwd: hereOr() }); break
    case 'split': if (id && D.onDesk(state.desk, id)) split(id); break
    case 'background': if (id && D.onDesk(state.desk, id)) toBackground(id); break
    case 'find': if (id) set({ find: state.find === id ? null : id }); break
    case 'clear': if (id) clear(id); break
    case 'next': goNext(); break
    case 'settings': set({ sheet: { kind: 'settings' } }); break
    case 'bigger': setFont(state.settings.fontSize + 1); break
    case 'smaller': setFont(state.settings.fontSize - 1); break
    case 'normal': setFont(freshState().settings.fontSize); break
    case 'close':
      if (state.sheet) set({ sheet: null })
      else if (state.find) set({ find: null })
      else if (state.desk.peek) desk({ ...state.desk, peek: null })
      else if (state.view === 'files' && state.tab) closing(state.tab)
      else window.close()
      break
    default: {
      const to = D.deskIds(state.desk)[Number(c.slice(5)) - 1]
      if (to) look(to)
    }
  }
}

export const hereOr = (): string => {
  const id = D.current(state.desk)
  return (id && state.terms[id]?.cwd) || state.roots[0] || state.home
}

// ------------------------------------------------------------------ starting up

const fileSubs = new Set<(dir: string) => void>()
export const onFiles = (fn: (dir: string) => void): void => void fileSubs.add(fn)

function hear(e: AppEvent): void {
  if (e.t === 'info') {
    const t = state.terms[e.id]
    if (!t) return
    const since = e.patch.running !== undefined && e.patch.running !== t.running ? Date.now() : t.since
    set({ terms: { ...state.terms, [e.id]: { ...t, ...e.patch, since } } })
  } else if (e.t === 'exit') gone([e.id])
  else if (e.t === 'lost') {
    gone(e.ids)
    say(`${e.ids.length === 1 ? 'A terminal keeps' : `${e.ids.length} terminals keep`} stopping. Letfly will try again when you reopen it.`)
  } else if (e.t === 'silent') {
    const silent = { ...state.silent }
    for (const id of e.ids) {
      if (e.on) silent[id] = e.ids
      else delete silent[id]
    }
    const s = state.sheet
    set({ silent, sheet: s?.kind === 'restart' && !silent[s.id] ? null : s })
  } else if (e.t === 'again') {
    const terms = { ...state.terms }
    for (const t of e.terms) terms[t.id] = { ...t, since: Date.now(), ...(terms[t.id]?.task ? { task: terms[t.id]!.task } : {}) }
    // One that was given up on a moment ago takes a place again.
    set({ terms, desk: D.reconcile(state.desk, Object.keys(terms)) })
    if (e.restarted) say(`${e.terms.length === 1 ? 'A terminal' : `${e.terms.length} terminals`} stopped unexpectedly. The folder and text are back, in a new shell.`)
  } else if (e.t === 'files') {
    if (state.entries[e.dir]) void load(e.dir).then(rewatch)
    for (const fn of fileSubs) fn(e.dir)
  } else if (e.t === 'touched') set({ touched: e.files })
  else if (e.t === 'quitting') quitting()
  else if (e.t === 'update') set({ update: e.update })
  else if (e.t === 'look-for-update') void lookForUpdate()
  else if (e.t === 'say') say(e.text)
  else if (e.t === 'full') set({ full: e.on })
  else if (e.t === 'show' && state.terms[e.id]) look(e.id)
}

export async function begin(): Promise<Awaited<ReturnType<typeof app.start>>> {
  // Listen before asking, so nothing said in between is missed.
  const early: AppEvent[] = []
  app.on((e) => (state.ready ? hear(e) : early.push(e)))
  const s = await app.start()
  const terms: Record<string, Term> = {}
  for (const t of s.terms) terms[t.id] = { ...t, since: Date.now(), ...(s.state.terms[t.id]?.task ? { task: s.state.terms[t.id]!.task } : {}) }
  set({
    ready: true, version: s.version, update: s.update, home: s.home, shells: s.shells, roots: s.state.roots, open: s.state.open, side: s.state.side, settings: s.state.settings, tabs: s.state.tabs, tab: s.state.tab,
    terms, silent: Object.fromEntries(s.silent.map((id) => [id, s.silent])), desk: D.reconcile(s.state.desk, Object.keys(terms)), full: await app.windowFull()
  })
  for (const e of early) hear(e)
  if (state.side === 'ex') await Promise.all(state.open.map(load))
  rewatch()
  setInterval(() => set({ now: Date.now() }), 20_000)
  void checkFolders()
  return s
}

export const nameOf = (path: string): string => (path === state.home ? '~' : baseName(path) || '/')
