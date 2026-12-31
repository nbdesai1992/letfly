import { emptyDesk, type Desk } from './desk'
import type { Agreed } from './envs'

/** What the app remembers between launches. */
export interface SavedTerm {
  cwd: string
  shell: string
  /** What it was started for, when that is known. */
  task?: string
  /** The environment it was started in, and the settings file it was given. Names only. */
  env?: string
  file?: string
  /** The folders those came from. The terminal may have moved on to another one since. */
  envAt?: string
  fileAt?: string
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
  /** Keep the record behind the Day page. */
  record: boolean
  /** Look for new versions once a day. */
  updates: boolean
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
  agreed: Record<string, Agreed>
  /** Files open in the Files view, and the one showing. */
  tabs: string[]
  tab: string | null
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
  settings: { fontSize: 12.5, shell: '', optionIsMeta: true, notify: true, badge: true, record: true, updates: true },
  agreed: {},
  tabs: [],
  tab: null,
  window: { width: 1440, height: 900 }
})

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const strs = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))] : [])
const num = (x: unknown, or: number, lo: number, hi: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : or)
const bool = (x: unknown, or: boolean): boolean => (typeof x === 'boolean' ? x : or)

/** One text field, if it is there and is text. */
const some = <K extends string>(o: Record<string, unknown>, k: K): { [P in K]?: string } => (typeof o[k] === 'string' ? ({ [k]: o[k] } as { [P in K]?: string }) : {})

/** Read saved state, keeping every part that makes sense and quietly replacing the rest. */
export function readState(raw: unknown): AppState {
  const s = obj(raw)
  const f = freshState()
  const d = obj(s.desk)
  const split = obj(d.split)
  const ys = Array.isArray(split.y) ? split.y : []
  const set = obj(s.settings)
  const w = obj(s.window)
  const tabs = strs(s.tabs).filter((p) => p.startsWith('/'))
  const terms: Record<string, SavedTerm> = {}
  for (const [id, t] of Object.entries(obj(s.terms))) {
    const o = obj(t)
    if (typeof o.cwd === 'string') terms[id] = { cwd: o.cwd, shell: typeof o.shell === 'string' ? o.shell : '', ...some(o, 'task'), ...some(o, 'env'), ...some(o, 'file'), ...some(o, 'envAt'), ...some(o, 'fileAt') }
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
      badge: bool(set.badge, true),
      record: bool(set.record, true),
      updates: bool(set.updates, true)
    },
    agreed: Object.fromEntries(Object.entries(obj(s.agreed)).filter(([p]) => p.startsWith('/')).map(([p, a]) => [p, { ...some(obj(a), 'env'), ...some(obj(a), 'label'), ...some(obj(a), 'over'), ...some(obj(a), 'start'), ...some(obj(a), 'no'), ...(obj(a).files ? { files: Object.fromEntries(Object.entries(obj(obj(a).files)).map(([name, all]) => [name, strs(all)])) } : {}) }])),
    tabs,
    tab: typeof s.tab === 'string' && tabs.includes(s.tab) ? s.tab : (tabs[0] ?? null),
    window: {
      width: num(w.width, 1440, MIN_WIDTH, 10_000),
      height: num(w.height, 900, MIN_HEIGHT, 10_000),
      ...(typeof w.x === 'number' && typeof w.y === 'number' ? { x: w.x, y: w.y } : {}),
      ...(w.full === true ? { full: true } : {})
    }
  }
}

/** The line shown where a terminal was started again in another environment. */
export interface Left {
  /** Names that are never set from a file. */
  never: string[]
  /** Names that were not in the file when you said yes to it. */
  fresh: string[]
}
export const nothingLeft: Left = { never: [], fresh: [] }
export const switchedLine = (label: string, file: string | null, left: Left = nothingLeft, lost = false): string =>
  `\x1b[0m\r\n\x1b[2m── Started again in ${label}${file ? `, with ${file}` : ''} ──${lost ? '\r\n   Some of the options it was started with could not be carried over.' : ''}${leftOut(file ?? '', left)}\x1b[0m\r\n\r\n`
const few = (names: string[]): string => `${names.slice(0, 6).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}`
const leftOut = (file: string, { never, fresh }: Left): string =>
  (never.length ? `\r\n   ${few(never)} in ${file} would change how programs run, so ${never.length === 1 ? 'it was' : 'they were'} left out.` : '') +
  (fresh.length ? `\r\n   ${few(fresh)} ${fresh.length === 1 ? 'is' : 'are'} new in ${file} since you chose it, and left out. Choose the file again to use ${fresh.length === 1 ? 'it' : 'them'}.` : '')
/** Shown above a new shell when a settings file asked for more than it gets. */
export const leftLine = (file: string, left: Left): string => (left.never.length || left.fresh.length ? `\x1b[2m${leftOut(file, left).trimStart()}\x1b[0m\r\n\r\n` : '')

/** The line shown between old text and a new shell after the Mac restarted. */
export function restartedLine(when: Date): string {
  const t = when.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return `\x1b[0m\r\n\x1b[2m── Restarted ${t}. Nothing was run again. ──\x1b[0m\r\n\r\n`
}
