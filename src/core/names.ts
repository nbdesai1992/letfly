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
  for (const r of roots) if ((p === trim(r) || p.startsWith(trim(r) + '/')) && (!best || r.length > best.length)) best = r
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
