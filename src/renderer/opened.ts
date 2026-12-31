import { useSyncExternalStore } from 'react'
import type { Draft } from '../core/bridge'
import { closeTab, whenChanged, type Letter } from '../core/files'
import { parent } from '../core/tree'
import type { Doc } from '../main/docs'
import { app, checkFolders, get, onFiles, rewatch, say, set } from './store'

/** Files open in the Files view. Kept apart from the rest, so typing never redraws the terminals. */
export interface Open {
  doc: Doc | null
  /** What was on disk when it was read, and which version that was. Null when there was no file. */
  base: string
  tag: string | null
  /** What you have typed, or null while you are only reading. */
  typed: string | null
  editing: boolean
  /** It changed on disk after you started typing, to this. Null means it was deleted. */
  clash: { doc: Doc | null } | null
}

let open: Record<string, Open | undefined> = {}
let letters: { files: Record<string, Letter>; plain: string[] } = { files: {}, plain: [] }
const subs = new Set<() => void>()
const changed = (): void => subs.forEach((f) => f())
const listen = (f: () => void): (() => void) => (subs.add(f), () => subs.delete(f))
export const useOpen = (path: string | null): Open | undefined => useSyncExternalStore(listen, () => (path ? open[path] : undefined))
export const useLetters = (): typeof letters => useSyncExternalStore(listen, () => letters)
export const isDirty = (path: string): boolean => !!open[path] && open[path].typed !== null && open[path].typed !== open[path].base
export const useDirty = (path: string): boolean => useSyncExternalStore(listen, () => isDirty(path))
const dirty = (): string[] => Object.keys(open).filter(isDirty)

function put(path: string, o: Partial<Open>): void {
  const was = open[path] ?? { doc: null, base: '', tag: null, typed: null, editing: false, clash: null }
  open = { ...open, [path]: { ...was, ...o } }
  keep(path)
  changed()
}

/** The app holds on to unsaved words, so closing the window or a crash in it loses nothing. */
const kept = new Map<string, string | null>()
let keeping = 0
function keep(path: string): void {
  const now = isDirty(path) ? open[path]!.typed : null
  if ((kept.get(path) ?? null) === now) return
  const first = !kept.get(path)
  kept.set(path, now)
  if (now === null) app.draft(path, null)
  // The first word at once, so that quitting right after it asks. The rest in small steps.
  else if (first) tellDrafts()
  else keeping ||= window.setTimeout(tellDrafts, 200)
}
function tellDrafts(): void {
  clearTimeout(keeping)
  keeping = 0
  for (const path of dirty()) {
    const o = open[path]!
    app.draft(path, { text: o.typed!, base: o.base, tag: o.tag })
  }
}

/** Show a file, opening it if needed. */
export async function openFile(path: string, how: { beside?: boolean; edit?: boolean } = {}): Promise<void> {
  const s = get()
  set({ view: 'files', tabs: s.tabs.includes(path) ? s.tabs : [...s.tabs, path], tab: path, desk: { ...s.desk, peek: null }, ...(how.beside === undefined ? {} : { beside: how.beside }), sel: { path, dir: false } })
  rewatch()
  await refresh(path)
  if (how.edit) edit(path)
}

const looking = (path: string): boolean => get().view === 'files' && get().tab === path && document.hasFocus()

export async function refresh(path: string): Promise<void> {
  const doc = await app.readDoc(path, looking(path)).catch(() => null)
  const o = open[path]
  // Closed meanwhile.
  if (!o && !get().tabs.includes(path)) return
  const text = doc?.text ?? null
  const fresh = { doc, base: text ?? '', tag: doc?.tag ?? null, typed: null, editing: false, clash: null }
  if (!o?.editing) return put(path, fresh)
  if (doc && doc.tag === o.tag) return put(path, { doc, clash: null })
  if (text === null || doc!.odd) return isDirty(path) ? put(path, { clash: { doc } }) : put(path, fresh)
  switch (whenChanged({ typed: o.typed, base: o.base, disk: text })) {
    // The same words, though the file may have been written again.
    case 'nothing': return put(path, { doc, base: text, tag: doc!.tag, clash: null })
    case 'reload': return put(path, { doc, base: text, tag: doc!.tag, typed: text, clash: null })
    default: return put(path, { clash: { doc } })
  }
}

export const canEdit = (doc: Doc | null | undefined): boolean => doc?.text != null && !doc.big && !doc.odd
export const edit = (path: string): void => {
  const o = open[path]
  if (o && canEdit(o.doc)) put(path, { editing: true, typed: o.typed ?? o.base })
}
export const typed = (path: string, text: string): void => {
  if (open[path]?.editing && open[path].typed !== text) put(path, { typed: text })
}
/** Back to reading. Words that were not saved are only dropped when you have said so. */
export const stopEditing = (path: string, sure = false): void => {
  const o = open[path]
  if (!o) return
  if (!sure && isDirty(path)) return set({ sheet: { kind: 'unsaved', path, stay: true } })
  put(path, { editing: false, typed: null, clash: null })
  if (o.clash || !o.doc) void refresh(path)
}

/** One save of a file at a time, in order. `mine` when you saw the other version and chose your own. */
const saves = new Map<string, Promise<boolean>>()
export function save(path: string, mine = false): Promise<boolean> {
  const next = (saves.get(path) ?? Promise.resolve(true)).then(() => write(path, mine))
  saves.set(path, next)
  return next
}
async function write(path: string, mine: boolean): Promise<boolean> {
  const o = open[path]
  if (!o?.editing || o.typed === null) return true
  // The question about it is on screen, and saving is not an answer to it.
  if (o.clash && !mine) return false
  const text = o.typed
  try {
    const r = await app.saveDoc(path, text, o.clash ? (o.clash.doc?.tag ?? null) : o.tag)
    if (!open[path]) return r.saved
    if (!r.saved) {
      put(path, { clash: { doc: r.doc } })
      return false
    }
    // You may have typed on while it was being saved.
    const more = open[path].typed !== text
    put(path, { doc: r.doc, base: text, tag: r.doc?.tag ?? null, clash: null, ...(more ? {} : { editing: false, typed: null }) })
    return true
  } catch (e) {
    say(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : 'It could not be saved.')
    return false
  }
}

export function shut(path: string, sure = false): void {
  if (!sure && isDirty(path)) return set({ sheet: { kind: 'unsaved', path } })
  const { [path]: _gone, ...rest } = open
  open = rest
  keep(path)
  set({ ...closeTab(get().tabs, get().tab, path) })
  const { tab, view } = get()
  if (tab && !open[tab]) void refresh(tab)
  if (!tab && view === 'files') set({ view: 'term' })
  rewatch()
  changed()
}

/** Save, then do something else. If it cannot be saved, show the file and what is wrong instead. */
export async function saveThen(path: string, then: () => void): Promise<void> {
  if (await save(path)) then()
  else void openFile(path)
}
export function askQuit(): void {
  tellDrafts()
  const files = dirty()
  if (files.length) set({ sheet: { kind: 'quit', files } })
  else app.quitNow()
}
export async function saveAllAndQuit(files: string[]): Promise<void> {
  for (const f of files)
    if (!(await save(f))) {
      app.quitLater()
      return openFile(f)
    }
  app.quitNow()
}

// ------------------------------------------------------------------ letters beside files

let due = 0
let asking = false
export function lettersSoon(ms = 250): void {
  if (due) return
  due = window.setTimeout(() => {
    due = 0
    if (asking) return lettersSoon(400)
    const s = get()
    if (s.side !== 'ex' || !s.roots.length) return
    asking = true
    void app.letters(s.roots).then((l) => {
      asking = false
      if (JSON.stringify(l) === JSON.stringify(letters)) return
      letters = l
      changed()
    }, () => (asking = false))
  }, ms)
}

export function startFiles(drafts: Record<string, Draft>): void {
  for (const [path, d] of Object.entries(drafts)) {
    put(path, { doc: null, base: d.base, tag: d.tag, typed: d.text, editing: true })
    if (!get().tabs.includes(path)) set({ tabs: [...get().tabs, path], tab: get().tab ?? path })
    void refresh(path)
  }
  onFiles((dir) => {
    lettersSoon()
    for (const p of get().tabs) if (parent(p) === dir && open[p]) void refresh(p)
    if (get().roots.includes(dir) || get().roots.includes(parent(dir))) checkSoon()
  })
  // Files in folders that are not being watched, and commits made elsewhere.
  window.addEventListener('focus', () => {
    lettersSoon()
    checkSoon()
    for (const p of get().tabs) if (open[p]) void refresh(p)
  })
  window.addEventListener('pagehide', tellDrafts)
}
let checking = 0
function checkSoon(): void {
  clearTimeout(checking)
  checking = window.setTimeout(() => void checkFolders(), 400)
}
