import { useSyncExternalStore } from 'react'
import { closeTab, whenChanged, type Letter } from '../core/files'
import { parent } from '../core/tree'
import type { Doc } from '../main/docs'
import { app, get, onFiles, rewatch, say, set } from './store'

/** Files open in the Files view. Kept apart from the rest, so typing never redraws the terminals. */
export interface Open {
  doc: Doc | null
  /** What was on disk when it was read. */
  base: string
  /** What you have typed, or null while you are only reading. */
  typed: string | null
  editing: boolean
  /** It changed on disk after you started typing. Null text means it was deleted. */
  clash: { disk: string | null } | null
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

function put(path: string, o: Partial<Open>): void {
  const was = open[path] ?? { doc: null, base: '', typed: null, editing: false, clash: null }
  open = { ...open, [path]: { ...was, ...o } }
  changed()
}

/** Show a file, opening it if needed. */
export async function openFile(path: string, how: { beside?: boolean; edit?: boolean } = {}): Promise<void> {
  const s = get()
  set({ view: 'files', tabs: s.tabs.includes(path) ? s.tabs : [...s.tabs, path], tab: path, desk: { ...s.desk, peek: null }, ...(how.beside === undefined ? {} : { beside: how.beside }), sel: { path, dir: false } })
  rewatch()
  await refresh(path)
  if (how.edit) edit(path)
}

export async function refresh(path: string): Promise<void> {
  const doc = await app.readDoc(path).catch(() => null)
  const o = open[path]
  if (!doc) return put(path, o?.editing && isDirty(path) ? { clash: { disk: null } } : { doc: null })
  const disk = doc.text ?? ''
  if (!o?.doc || doc.text === null) return put(path, { doc, base: disk })
  switch (whenChanged({ typed: o.editing ? o.typed : null, base: o.base, disk })) {
    case 'nothing': return put(path, { doc, clash: null })
    case 'reload': return put(path, { doc, base: disk, typed: o.editing ? disk : null, clash: null })
    default: return put(path, { clash: { disk } })
  }
}

export const edit = (path: string): void => {
  const o = open[path]
  if (o?.doc?.text != null && !o.doc.big) put(path, { editing: true, typed: o.typed ?? o.base })
}
export const typed = (path: string, text: string): void => {
  if (open[path]?.editing && open[path].typed !== text) put(path, { typed: text })
}
export const stopEditing = (path: string): void => {
  const o = open[path]
  if (!o) return
  put(path, { editing: false, typed: null, clash: null })
  if (o.clash) void refresh(path)
}

export async function save(path: string): Promise<boolean> {
  const o = open[path]
  if (!o?.editing || o.typed === null) return true
  const text = o.typed
  try {
    // When you have seen the other version and chose yours, it is the one being replaced.
    const r = await app.saveDoc(path, text, o.clash ? o.clash.disk : o.base)
    if (!r.saved) {
      put(path, { clash: { disk: r.disk } })
      return false
    }
    put(path, { base: text, clash: null, editing: open[path]?.typed !== text, typed: open[path]?.typed === text ? null : (open[path]?.typed ?? null) })
    await refresh(path)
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
  set({ ...closeTab(get().tabs, get().tab, path) })
  const { tab, view } = get()
  if (tab && !open[tab]) void refresh(tab)
  if (!tab && view === 'files') set({ view: 'term' })
  rewatch()
  changed()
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

export function startFiles(): void {
  onFiles((dir) => {
    lettersSoon()
    for (const p of get().tabs) if (parent(p) === dir && open[p]) void refresh(p)
  })
  // Files in folders that are not being watched, and commits made elsewhere.
  window.addEventListener('focus', () => {
    lettersSoon()
    for (const p of get().tabs) if (open[p]) void refresh(p)
  })
}
