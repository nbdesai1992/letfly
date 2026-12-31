/**
 * The desk: up to four terminals, two by two, and everything else in the
 * background. Nothing here ever moves a terminal unless a person asked.
 */
export const MAX_ON_DESK = 4

export type Edge = 'l' | 'r' | 't' | 'b' | 'c'

export interface Desk {
  /** One or two columns, each holding one or two terminals. */
  cols: string[][]
  bg: string[]
  focus: string | null
  /** A background terminal opened over the desk, without joining it. */
  peek: string | null
  split: { x: number; y: [number, number] }
}

export const emptyDesk = (): Desk => ({ cols: [], bg: [], focus: null, peek: null, split: { x: 0.5, y: [0.5, 0.5] } })

export const deskIds = (d: Desk): string[] => d.cols.flat()
export const allIds = (d: Desk): string[] => [...deskIds(d), ...d.bg]
export const onDesk = (d: Desk, id: string): boolean => d.cols.some((c) => c.includes(id))
export const isFull = (d: Desk): boolean => deskIds(d).length >= MAX_ON_DESK
/** Terminals someone can see right now, which are the only ones worth drawing. */
export const visibleIds = (d: Desk): string[] => (d.peek ? [...deskIds(d), d.peek] : deskIds(d))

const without = (cols: string[][], id: string): string[][] => cols.map((c) => c.filter((x) => x !== id)).filter((c) => c.length)

function settle(d: Desk): Desk {
  const here = deskIds(d)
  return {
    ...d,
    focus: d.focus && here.includes(d.focus) ? d.focus : (here[0] ?? null),
    peek: d.peek && d.bg.includes(d.peek) ? d.peek : null
  }
}

/** Take a terminal out of wherever it is. */
export function remove(d: Desk, id: string): Desk {
  return settle({ ...d, cols: without(d.cols, id), bg: d.bg.filter((x) => x !== id) })
}

/** Put a terminal in the next free place: beside, then below. Null when the desk is full. */
export function place(d: Desk, id: string, near: string | null = d.focus): Desk | null {
  const cols = without(d.cols, id).map((c) => [...c])
  if (cols.flat().length >= MAX_ON_DESK) return null
  const at = Math.max(0, cols.findIndex((c) => near !== null && c.includes(near)))
  const mine = cols[at]
  const other = cols[1 - at]
  if (cols.length < 2) cols.splice(cols.length ? at + 1 : 0, 0, [id])
  else if (mine && mine.length < 2) mine.splice(near !== null && mine.includes(near) ? mine.indexOf(near) + 1 : mine.length, 0, id)
  else other!.push(id)
  return { ...d, cols, bg: d.bg.filter((x) => x !== id), focus: id, peek: d.peek === id ? null : d.peek }
}

/** Which edges of `target` could take `id`, once `id` has left its old place. */
export function edgesFor(d: Desk, id: string, target: string): Edge[] {
  if (id === target) return []
  const cols = without(d.cols, id)
  const col = cols.find((c) => c.includes(target))
  if (!col) return []
  return [...(cols.length < 2 ? (['l', 'r'] as Edge[]) : []), ...(col.length < 2 ? (['t', 'b'] as Edge[]) : []), 'c']
}

/** What dropping at this point of a pane means. `x` and `y` run from 0 to 1. */
export function zoneAt(d: Desk, id: string, target: string, x: number, y: number): Edge | null {
  const edges = edgesFor(d, id, target)
  if (!edges.length) return null
  const far: Record<Edge, number> = { l: x, r: 1 - x, t: y, b: 1 - y, c: 1 }
  const near = edges.filter((e) => e !== 'c').sort((a, b) => far[a] - far[b])[0]
  return near && far[near] < 0.32 ? near : 'c'
}

export function drop(d: Desk, id: string, target: string, edge: Edge): Desk {
  if (!edgesFor(d, id, target).includes(edge)) return d
  if (edge === 'c') return onDesk(d, id) ? swapPlaces(d, id, target) : swapIn(d, id, target)
  const cols = without(d.cols, id).map((c) => [...c])
  const c = cols.findIndex((x) => x.includes(target))
  const r = cols[c]!.indexOf(target)
  if (edge === 'l') cols.splice(c, 0, [id])
  else if (edge === 'r') cols.splice(c + 1, 0, [id])
  else cols[c]!.splice(edge === 't' ? r : r + 1, 0, id)
  return settle({ ...d, cols, bg: d.bg.filter((x) => x !== id), focus: id })
}

function swapPlaces(d: Desk, a: string, b: string): Desk {
  return { ...d, cols: d.cols.map((c) => c.map((x) => (x === a ? b : x === b ? a : x))), focus: a }
}

/** A background terminal takes a desk terminal's place, and that one takes its place in the list. */
export function swapIn(d: Desk, id: string, target: string): Desk {
  if (!d.bg.includes(id) || !onDesk(d, target)) return d
  return settle({
    ...d,
    cols: d.cols.map((c) => c.map((x) => (x === target ? id : x))),
    bg: d.bg.map((x) => (x === id ? target : x)),
    focus: id
  })
}

export function toBackground(d: Desk, id: string, at = 0): Desk {
  const bg = d.bg.filter((x) => x !== id)
  bg.splice(Math.max(0, Math.min(at, bg.length)), 0, id)
  return settle({ ...d, cols: without(d.cols, id), bg, peek: d.peek === id ? null : d.peek })
}

/** Look at a terminal: focus it if it is on the desk, or open it over the desk if it is not. */
export function look(d: Desk, id: string): Desk {
  if (onDesk(d, id)) return { ...d, focus: id, peek: null }
  return d.bg.includes(id) ? { ...d, peek: id } : d
}

/** The terminal that typing and shortcuts apply to. */
export const current = (d: Desk): string | null => d.peek ?? d.focus

const clamp = (f: number): number => Math.min(0.8, Math.max(0.2, f))

export function resize(d: Desk, which: 'x' | 0 | 1, to: number): Desk {
  if (!Number.isFinite(to)) return d
  if (which === 'x') return { ...d, split: { ...d.split, x: clamp(to) } }
  const y: [number, number] = [...d.split.y]
  y[which] = clamp(to)
  return { ...d, split: { ...d.split, y } }
}

/** Match a saved desk to the terminals that really exist. New ones wait in the background. */
export function reconcile(d: Desk, live: string[]): Desk {
  const has = new Set(live)
  const seen = new Set<string>()
  const once = (id: string): boolean => has.has(id) && !seen.has(id) && !!seen.add(id)
  const cols = d.cols.slice(0, 2).map((c) => c.slice(0, 2).filter(once)).filter((c) => c.length)
  const bg = d.bg.filter(once)
  return settle({ ...d, cols, bg: [...bg, ...live.filter((id) => !seen.has(id))] })
}
