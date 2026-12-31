import { rootOf } from './names'
/** The Explorer's rules, matching how VS Code orders, hides and names things. */
export interface Entry {
  name: string
  dir: boolean
  link?: boolean
}

/** Kept out of sight, as VS Code does. */
const HIDDEN = new Set(['.git', '.svn', '.hg', '.DS_Store', 'CVS', 'Thumbs.db'])

const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function arrange(list: Entry[]): Entry[] {
  return list.filter((e) => !HIDDEN.has(e.name)).sort((a, b) => Number(b.dir) - Number(a.dir) || order.compare(a.name, b.name))
}

export const join = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)
export const parent = (path: string): string => path.slice(0, Math.max(1, path.lastIndexOf('/')))
export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** A reason a new file or folder cannot have this name, or null when it can. */
export function badName(name: string, siblings: Entry[]): string | null {
  const n = name.trim()
  if (!n) return 'Type a name.'
  if (n.startsWith('/')) return 'A name cannot start with a slash.'
  if (n.split('/').some((p) => p === '..' || p === '.' || p === '')) return 'That is not a valid name.'
  if (n.includes('\0') || new TextEncoder().encode(n.split('/').at(-1)).length > 255) return 'That name is too long.'
  if (!n.includes('/') && siblings.some((s) => s.name.toLowerCase() === n.toLowerCase())) return `“${n}” already exists here.`
  return null
}

/**
 * Which folder's guide line is lit: the one holding whatever is selected.
 * An open folder that is selected lights its own.
 */
export function litFolder(selected: string | null, isDir: boolean, isOpen: boolean): string | null {
  if (!selected) return null
  return isDir && isOpen ? selected : parent(selected)
}

export type Icon = 'gear' | 'pic' | 'grid' | 'code' | 'text'

export function iconFor(name: string): Icon {
  if (/^\.env|^\.[a-z]+(rc|ignore)$|\.(toml|json|ya?ml|ini|lock|cfg|conf)$|file$/i.test(name)) return 'gear'
  if (/\.(svg|png|jpe?g|gif|webp|avif|ico|heic|pdf)$/i.test(name)) return 'pic'
  if (/\.(csv|tsv|xlsx?|parquet|db|sqlite)$/i.test(name)) return 'grid'
  if (/\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|c|h|cpp|java|kt|swift|sh|zsh|bash|fish|css|scss|html|vue|svelte|sql)$/i.test(name)) return 'code'
  return 'text'
}

/** Kinds of file that do something when opened, rather than show something. */
export const wouldRun = (path: string): boolean =>
  /\.(app|command|tool|terminal|workflow|action|scpt|scptd|applescript|pkg|mpkg|dmg|iso|jar|inetloc|fileloc|ftploc|afploc|vncloc|webloc|url|prefpane|kext|plugin|qlgenerator|saver|mobileconfig|configprofile|shortcut)$/i.test(path)

/** The row a terminal shows up on: the deepest folder that is visible on the way to it. */
export function rowFor(cwd: string, roots: string[], open: string[]): string | null {
  const root = rootOf(cwd, roots)
  if (!root) return null
  let at = root.replace(/(.)\/+$/, '$1')
  while (open.includes(at) && cwd !== at) at = join(at, cwd.slice(at === '/' ? 1 : at.length + 1).split('/')[0]!)
  return at
}
