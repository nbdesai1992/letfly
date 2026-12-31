import { emptyDesk, type Desk } from './desk'

/** What the app remembers between launches. */
export interface SavedTerm {
  cwd: string
  shell: string
  /** What it was started for, when that is known. */
  task?: string
}

export interface Settings {
  fontSize: number
  /** Path of the shell for new terminals. Empty means the one the Mac account uses. */
  shell: string
  /** Option works as Meta, which many terminal programs expect. Off types accents instead. */
  optionIsMeta: boolean
  /** Say so in macOS when a terminal needs you and the app is not in front. */
  notify: boolean
  /** Count what is new on the Dock icon. */
  badge: boolean
}

export interface AppState {
  v: 1
  roots: string[]
  /** Folders opened in the Explorer. */
  open: string[]
  side: 'terms' | 'ex' | null
  desk: Desk
  terms: Record<string, SavedTerm>
  settings: Settings
  window: { x?: number; y?: number; width: number; height: number; full?: boolean }
}

export const MIN_WIDTH = 1100
export const MIN_HEIGHT = 720
export const FONT_MIN = 9
export const FONT_MAX = 28

export const freshState = (): AppState => ({
  v: 1,
  roots: [],
  open: [],
  side: 'terms',
  desk: emptyDesk(),
  terms: {},
  settings: { fontSize: 12.5, shell: '', optionIsMeta: true, notify: true, badge: true },
  window: { width: 1440, height: 900 }
})

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const strs = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))] : [])
const num = (x: unknown, or: number, lo: number, hi: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : or)
const bool = (x: unknown, or: boolean): boolean => (typeof x === 'boolean' ? x : or)

/** Read saved state, keeping every part that makes sense and quietly replacing the rest. */
export function readState(raw: unknown): AppState {
  const s = obj(raw)
  const f = freshState()
  const d = obj(s.desk)
  const split = obj(d.split)
  const ys = Array.isArray(split.y) ? split.y : []
  const set = obj(s.settings)
  const w = obj(s.window)
  const terms: Record<string, SavedTerm> = {}
  for (const [id, t] of Object.entries(obj(s.terms))) {
    const o = obj(t)
    if (typeof o.cwd === 'string') terms[id] = { cwd: o.cwd, shell: typeof o.shell === 'string' ? o.shell : '', ...(typeof o.task === 'string' ? { task: o.task } : {}) }
  }
  return {
    v: 1,
    roots: strs(s.roots).filter((p) => p.startsWith('/')),
    open: strs(s.open),
    side: s.side === 'ex' || s.side === 'terms' || s.side === null ? s.side : f.side,
    desk: {
      cols: Array.isArray(d.cols) ? d.cols.map(strs).filter((c) => c.length) : [],
      bg: strs(d.bg),
      focus: typeof d.focus === 'string' ? d.focus : null,
      peek: null,
      split: { x: num(split.x, 0.5, 0.2, 0.8), y: [num(ys[0], 0.5, 0.2, 0.8), num(ys[1], 0.5, 0.2, 0.8)] }
    },
    terms,
    settings: {
      fontSize: num(set.fontSize, f.settings.fontSize, FONT_MIN, FONT_MAX),
      shell: typeof set.shell === 'string' ? set.shell : '',
      optionIsMeta: bool(set.optionIsMeta, true),
      notify: bool(set.notify, true),
      badge: bool(set.badge, true)
    },
    window: {
      width: num(w.width, 1440, MIN_WIDTH, 10_000),
      height: num(w.height, 900, MIN_HEIGHT, 10_000),
      ...(typeof w.x === 'number' && typeof w.y === 'number' ? { x: w.x, y: w.y } : {}),
      ...(w.full === true ? { full: true } : {})
    }
  }
}

/** The line shown between old text and a new shell after the Mac restarted. */
export function restartedLine(when: Date): string {
  const t = when.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return `\x1b[0m\r\n\x1b[2m── Restarted ${t}. Nothing was run again. ──\x1b[0m\r\n\r\n`
}
