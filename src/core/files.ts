import { baseName } from './tree'

/** How a file is shown before anyone edits it. */
export type Kind = 'markdown' | 'html' | 'image' | 'pdf' | 'csv' | 'env' | 'code'

/** Bigger than this, it is shown without colors, and cannot be edited here. */
export const BIG = 5 * 1024 * 1024

export function kindOf(path: string): Kind {
  const name = baseName(path).toLowerCase()
  if (/^\.env(\..+)?$|\.env$/.test(name)) return 'env'
  const ext = /\.([^.]+)$/.exec(name)?.[1] ?? ''
  if (['md', 'markdown', 'mdown'].includes(ext)) return 'markdown'
  if (['html', 'htm'].includes(ext)) return 'html'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'].includes(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (['csv', 'tsv'].includes(ext)) return 'csv'
  return 'code'
}

/** Text has no zero bytes. A look at the start is enough, as git does it. */
export const looksBinary = (start: Uint8Array): boolean => start.subarray(0, 8000).includes(0)

/** A file's text, and whether it really is text we can write back without changing the rest of it. */
export function decode(bytes: Uint8Array): { text: string; odd: boolean; bom: boolean } {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const body = bom ? bytes.subarray(3) : bytes
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body), odd: false, bom }
  } catch {
    // An older encoding, most often this one. Good enough to read, and not to save.
    return { text: new TextDecoder('windows-1252').decode(body), odd: true, bom }
  }
}

/** One line of a settings file, with its value kept apart so it is never shown by accident. */
export interface EnvLine {
  /** What is safe to show: a name, a comment, or an empty line. */
  shown: string
  value: string | null
}

/** Splits a .env file into names and values. A value in quotes can run over several lines, and all of it is a value. */
export function envLines(text: string): EnvLine[] {
  const out: EnvLine[] = []
  let open: { line: EnvLine; quote: string } | null = null
  for (const l of text.split(/\r?\n/)) {
    if (open) {
      open.line.value += `\n${l}`
      if (ends(l, open.quote)) open = null
      continue
    }
    // A setting that was commented out still has its value in it.
    const m = /^(\s*(?:#[#\s]*)?(?:export\s+)?[\w.-]+\s*[=:])(.*)$/.exec(l)
    if (!l.trim() || /^\s*#/.test(l)) {
      if (m && m[2]!.trim() && (m[1]!.endsWith('=') || !/\s/.test(m[2]!.trim()))) out.push({ shown: m[1]!, value: m[2]! })
      // Neither is a comment the place for something that looks like a key.
      else out.push({ shown: l.replace(/(?=\S*\d)(?=\S*[a-zA-Z])\S{16,}/g, '••••••••'), value: null })
      continue
    }
    // Not a name and a value, so it could be anything, a key that lost its name included.
    const line: EnvLine = m?.[1]?.endsWith('=') ? { shown: m[1], value: m[2]! } : { shown: '', value: l }
    out.push(line)
    const quote = /^\s*(["'`])/.exec(line.value!)?.[1]
    if (quote && !ends(line.value!.trim().slice(1), quote)) open = { line, quote }
  }
  return out
}
const ends = (s: string, quote: string): boolean => new RegExp(`(^|[^\\\\])${quote}\\s*(#.*)?$`).test(s)

/** The names and values a program would get from a .env file. */
export function envValues(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { shown, value } of envLines(text)) {
    const name = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=$/.exec(shown)?.[1]
    if (!name || value === null) continue
    const v = value.trim()
    const quoted = /^(["'`])([\s\S]*)\1\s*(?:#.*)?$/.exec(v)
    out[name] = !quoted ? v.replace(/\s+#.*$/, '') : quoted[1] === '"' ? quoted[2]!.replace(/\\n/g, '\n').replace(/\\(["\\$])/g, '$1') : quoted[2]!
  }
  return out
}

/** A CSV or TSV file as rows of cells. Quoted cells can hold commas, quotes and line breaks. */
export function readTable(text: string, sep: ',' | '\t', most = 2000): { rows: string[][]; more: boolean } {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = (): void => {
    row.push(cell)
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n') {
      endRow()
      if (rows.length >= most) return { rows, more: i < text.length - 1 }
    } else if (c !== '\r') cell += c
  }
  if (cell || row.length) endRow()
  return { rows, more: false }
}

/** What to do when a file that is open here changes on disk. Your typing is never thrown away silently. */
export function whenChanged(o: { typed: string | null; base: string; disk: string | null }): 'nothing' | 'reload' | 'ask' | 'gone' {
  if (o.disk === null) return 'gone'
  if (o.disk === o.base) return 'nothing'
  if (o.typed === null || o.typed === o.base) return 'reload'
  // Someone made the very change you were making.
  return o.typed === o.disk ? 'reload' : 'ask'
}

export type Letter = 'M' | 'U' | 'A' | 'D' | 'R' | 'C'

/** `git status --porcelain=v1 -z`, as the letters VS Code shows. Paths are relative to the repository. */
export function gitLetters(out: string): Map<string, Letter> {
  const letters = new Map<string, Letter>()
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (p.length < 4) continue
    const [x, y, path] = [p[0]!, p[1]!, p.slice(3)]
    // A rename is followed by its old name.
    if (x === 'R' || x === 'C') i++
    const letter = x === '?' ? 'U' : 'UAD'.includes(x) && 'UAD'.includes(y) && (x === 'U' || y === 'U' || x === y) ? 'C' : y !== ' ' ? y : x
    if ('MUADRC'.includes(letter)) letters.set(path, letter as Letter)
    else if (letter === 'T') letters.set(path, 'M')
  }
  return letters
}

/** Tabs after closing one: the neighbor takes its place. */
export function closeTab(tabs: string[], tab: string | null, gone: string): { tabs: string[]; tab: string | null } {
  const i = tabs.indexOf(gone)
  const rest = tabs.filter((t) => t !== gone)
  return { tabs: rest, tab: tab === gone ? (rest[Math.min(i, rest.length - 1)] ?? null) : tab }
}
