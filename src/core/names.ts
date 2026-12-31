/** What a terminal is called: the folder it is in, and nothing cleverer. */
export function folderName(cwd: string, home: string): string {
  const p = trim(cwd)
  if (p === trim(home)) return '~'
  return p.slice(p.lastIndexOf('/') + 1) || '/'
}

const trim = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p)

export function tilde(path: string, home: string): string {
  const p = trim(path)
  const h = trim(home)
  return p === h ? '~' : p.startsWith(h + '/') ? '~' + p.slice(h.length) : p
}

/** The open folder a path belongs to. The deepest one wins when folders sit inside each other. */
export function rootOf(path: string, roots: string[]): string | null {
  const p = trim(path)
  let best: string | null = null
  for (const r of roots) if ((p === trim(r) || p.startsWith(trim(r) === '/' ? '/' : trim(r) + '/')) && (!best || r.length > best.length)) best = r
  return best
}

/** "_posts in blog": the project a subfolder belongs to, when it is not obvious from the name. */
export function inside(cwd: string, roots: string[], home: string): string | null {
  const root = rootOf(cwd, roots)
  return root && trim(root) !== trim(cwd) ? folderName(root, home) : null
}

export function cut(text: string, max = 30): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

export function ago(ms: number): string {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d`
}

export interface Named {
  id: string
  cwd: string
  shell: string
  running: string | null
  last: string | null
  task?: string
  createdAt: number
}

/**
 * The line under each name. The name is only the folder, so this is what tells
 * two terminals in one folder apart: the command running now, what it was
 * started for, or the last command. If all of that matches too, they are counted.
 */
export function under(terms: Named[]): Record<string, string> {
  const out: Record<string, string> = {}
  const seen = new Map<string, number>()
  for (const t of [...terms].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))) {
    const text = cut(t.running ?? t.task ?? t.last ?? t.shell, 60)
    const key = `${trim(t.cwd)}\n${text}`
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    out[t.id] = n > 1 ? `${text} (${n})` : text
  }
  return out
}
