import { baseName } from './tree'
import { agreement, type Workspace } from './workspace'

/** A set of tools a terminal can use: one Python, one Node, or just what your login gives you. */
export interface Env {
  /** Stays the same between visits, so a choice can be kept. */
  id: string
  label: string
  /** The folder with its programs, put first on the path. Null means nothing is changed. */
  bin: string | null
  /** Names that tools look for, such as VIRTUAL_ENV. */
  set: Record<string, string>
  /** The folder it was found from. */
  at?: string
  /** Its programs came with the folder, so they are only used once you have picked them there. */
  inside?: true
}

export const LOGIN: Env = { id: 'login', label: 'Login shell', bin: null, set: {} }

/** What was found on disk. Gathering it is someone else's job, so the rules can be tested. */
export interface Found {
  /** Python environments inside the folder, with the text of their pyvenv.cfg. */
  venvs: { path: string; cfg: string }[]
  /** `inside` when it is really in the folder, whatever path led to it. */
  conda: { path: string; python: string | null; base: boolean; inside?: boolean }[]
  /** Contents of .nvmrc or .node-version, and the versions nvm has installed. */
  nodeWanted: string | null
  nodeUsed: boolean
  nodes: { version: string; path: string }[]
  rubyWanted: string | null
  rubies: { version: string; path: string }[]
}

const minor = (v: string): string => v.split('.').slice(0, 2).join('.')
const parts = (v: string): number[] => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
export function newer(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
  return 0
}

const LTS: Record<string, number> = { gallium: 16, hydrogen: 18, iron: 20, jod: 22, krypton: 24 }

/** Which installed version a file such as .nvmrc is asking for. */
export function matching(wanted: string, have: string[]): string | null {
  const w = wanted.trim().split('\n')[0]!.trim().replace(/^v/, '')
  const sorted = [...have].sort(newer)
  if (/^(node|stable|latest|\*)$/.test(w)) return sorted[0] ?? null
  const named = LTS[w.replace('lts/', '')]
  if (named) return sorted.find((v) => parts(v)[0] === named) ?? null
  if (w.startsWith('lts')) return sorted.find((v) => parts(v)[0]! % 2 === 0) ?? null
  if (!/^\d/.test(w)) return null
  return sorted.find((v) => v.replace(/^v/, '') === w || v.replace(/^v/, '').startsWith(`${w}.`)) ?? null
}

/** Everything a folder offers, best guess first. The login shell is always last, and is the answer when nothing else fits. */
export function offers(f: Found): Env[] {
  const out: Env[] = []
  for (const v of [...f.venvs].sort((a, b) => Number(baseName(b.path) === '.venv') - Number(baseName(a.path) === '.venv'))) {
    const version = /^version(?:_info)?\s*=\s*(\d+\.\d+)/m.exec(v.cfg)?.[1]
    // A folder could be named so that its label reads like one of your own.
    const name = /^conda /i.test(baseName(v.path)) ? `./${baseName(v.path)}` : baseName(v.path)
    out.push({ id: `venv:${baseName(v.path)}`, label: `Python${version ? ` ${version}` : ''} (${name})`, bin: `${v.path}/bin`, set: { VIRTUAL_ENV: v.path }, inside: true })
  }
  const nodes = [...f.nodes].sort((a, b) => newer(a.version, b.version))
  const wanted = f.nodeWanted ? matching(f.nodeWanted, nodes.map((n) => n.version)) : null
  const node = (n: Found['nodes'][number]): Env => ({ id: `node:${n.version}`, label: `Node ${label(n.version, nodes)}`, bin: `${n.path}/bin`, set: { NVM_BIN: `${n.path}/bin` } })
  if (wanted) out.push(node(nodes.find((n) => n.version === wanted)!))
  const rubies = [...f.rubies].sort((a, b) => newer(a.version, b.version))
  const ruby = f.rubyWanted ? matching(f.rubyWanted, rubies.map((r) => r.version)) : null
  if (ruby) out.push(...rubies.filter((r) => r.version === ruby).map((r) => ({ id: `ruby:${r.version}`, label: `Ruby ${minor(r.version)}`, bin: `${r.path}/bin`, set: { RBENV_VERSION: r.version } })))
  // The others are offered, and never chosen for you.
  if (f.nodeUsed) for (const n of nodes) if (n.version !== wanted) out.push(node(n))
  for (const c of f.conda) {
    const name = c.inside ? `./${baseName(c.path)}` : c.base ? 'conda base' : `conda ${baseName(c.path)}`
    out.push({ id: `conda:${c.path}`, label: `Python${c.python ? ` ${minor(c.python)}` : ''} (${name})`, bin: `${c.path}/bin`, set: { CONDA_PREFIX: c.path, CONDA_DEFAULT_ENV: c.base ? 'base' : baseName(c.path) }, ...(c.inside ? { inside: true as const } : {}) })
  }
  return [...out, LOGIN]
}

/** "22" says enough, unless two installed versions both start with it. */
function label(version: string, all: { version: string }[]): string {
  const major = parts(version)[0]!
  return all.filter((n) => parts(n.version)[0] === major).length > 1 ? version.replace(/^v/, '') : String(major)
}

/**
 * Programs inside a folder came with it, and going first on the path they could stand
 * in for any command you type. So they are offered, and only used once you have picked them there.
 */
export const isInside = (e: { inside?: true }): boolean => !!e.inside

/** What someone said yes to for a folder. Kept by the app, and never in the folder itself. */
export interface Agreed {
  /** The environment picked there, which new terminals use, and its label, which outlives a version. */
  env?: string
  label?: string
  /** What the folder's own settings said when it was picked. If they say something else now, they win. */
  over?: string
  /** Exactly which commands may run when it is opened. */
  start?: string
  /** Settings that were shown and turned down, so they are not brought up again. */
  no?: string
  /** For each settings file, the names in it when you said yes. A new name waits for another yes. */
  files?: Record<string, string[]>
}

/** What a new terminal in a folder uses when nobody says, and whether its settings wait for a yes. */
export function choose(f: Found, w: Workspace, agreed: Agreed = {}, names: string[] = []): { usual: Env; asks: boolean; declined: boolean } {
  const all = offers(f)
  const named = all.find((e) => e.label === w.environment)
  const exactly = agreement(w, names)
  // Naming programs from inside the folder is as good as a command. It needs the same yes.
  const asks = (w.start.length > 0 || !!w.settingsFile || (!!named && isInside(named) && agreed.env !== named.id)) && agreed.start !== exactly
  const mine = agreed.env !== undefined && (agreed.over ?? w.environment ?? '') === (w.environment ?? '')
  // The version you picked may have been replaced by the next one, under the same label.
  const before = mine ? (all.find((e) => e.id === agreed.env) ?? all.find((e) => e.label === agreed.label && !isInside(e))) : undefined
  return { usual: before ?? (named && !asks ? named : usual(f)), asks, declined: asks && agreed.no === exactly }
}

/** What the folder asks for from your own Mac, or your login. */
export function usual(f: Found): Env {
  const all = offers(f)
  const node = f.nodeWanted && matching(f.nodeWanted, f.nodes.map((n) => n.version))
  const ruby = f.rubyWanted && matching(f.rubyWanted, f.rubies.map((r) => r.version))
  return (node && all.find((e) => e.id === `node:${node}`)) || (ruby && all.find((e) => e.id === `ruby:${ruby}`)) || LOGIN
}
