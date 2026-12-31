/**
 * Markdown, read into a small tree that the interface draws as elements. No HTML is
 * ever made from the text, so a file from someone else cannot put anything on the page
 * but words, links and pictures.
 */
export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong' | 'em' | 'del'; of: Inline[] }
  | { t: 'link'; href: string; of: Inline[] }
  | { t: 'image'; src: string; alt: string }
  | { t: 'br' }

export type Block =
  | { t: 'h'; level: number; of: Inline[] }
  | { t: 'p'; of: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; of: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: { done: boolean | null; of: Block[] }[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' }

const FENCE = /^ {0,3}(```+|~~~+)\s*([\w+#.-]*)/
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/
const HEAD = /^ {0,3}(#{1,6})(?= |$)/
/** What a heading says, without the marks that may close it. */
const headed = (l: string, marks: string): string => {
  const t = l.slice(l.indexOf(marks) + marks.length).trim()
  const open = t.replace(/#+$/, '')
  return open === t || open === '' || open.endsWith(' ') ? open.trim() : t
}
const cells = (l: string): string[] => l.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))

/** How much looking around one file is worth. A file made to waste time is shown as it is written, from there on. */
const PATIENCE = 3e8
let patience = PATIENCE

export function markdown(text: string): Block[] {
  patience = PATIENCE
  let src = text.replace(/\r\n?/g, '\n')
  // Notes for a site builder at the top of a file are not part of what it says.
  src = src.replace(/^---\n[\s\S]*?\n---(\n|$)/, '')
  return blocks(src.split('\n'), 0)
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]!
    if (!l.trim()) {
      i++
      continue
    }
    const fence = FENCE.exec(l)
    if (fence) {
      const code: string[] = []
      const end = fence[1]!
      for (i++; i < lines.length && !(lines[i]!.trim().startsWith(end) && !lines[i]!.trim().slice(end.length).trim()); i++) code.push(lines[i]!)
      i++
      out.push({ t: 'code', lang: fence[2]!, text: code.join('\n') })
      continue
    }
    const head = HEAD.exec(l)
    if (head) {
      out.push({ t: 'h', level: head[1]!.length, of: inline(headed(l, head[1]!)) })
      i++
      continue
    }
    if (RULE.test(l)) {
      out.push({ t: 'hr' })
      i++
      continue
    }
    if (/^ {0,3}>/.test(l)) {
      const inner: string[] = []
      while (i < lines.length && lines[i]!.trim() && (/^ {0,3}>/.test(lines[i]!) || !ITEM.test(lines[i]!))) inner.push(lines[i++]!.replace(/^ {0,3}> ?/, ''))
      out.push({ t: 'quote', of: depth < 8 ? blocks(inner, depth + 1) : [{ t: 'p', of: inline(inner.join(' ')) }] })
      continue
    }
    if (ITEM.test(l)) {
      const [list, next] = readList(lines, i, depth)
      out.push(list)
      i = next
      continue
    }
    if (l.includes('|') && /^[\s|:-]+$/.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('-') && lines[i + 1]!.includes('|')) {
      const headCells = cells(l)
      const rows: Inline[][][] = []
      for (i += 2; i < lines.length && lines[i]!.includes('|') && lines[i]!.trim(); i++) {
        const c = cells(lines[i]!)
        rows.push(headCells.map((_, k) => inline(c[k] ?? '')))
      }
      out.push({ t: 'table', head: headCells.map((c) => inline(c)), rows })
      continue
    }
    if (/^ {4}/.test(l)) {
      const code: string[] = []
      while (i < lines.length && (/^ {4}/.test(lines[i]!) || !lines[i]!.trim())) code.push(lines[i++]!.slice(4))
      out.push({ t: 'code', lang: '', text: code.join('\n').trimEnd() })
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && !FENCE.test(lines[i]!) && !HEAD.test(lines[i]!) && !/^ {0,3}>/.test(lines[i]!) && !(para.length && (ITEM.test(lines[i]!) || RULE.test(lines[i]!)))) {
      para.push(lines[i++]!)
      // A line of = or - under words makes them a heading.
      const under = /^ {0,3}(=+|-+) *$/.exec(lines[i] ?? '')
      if (under) {
        i++
        out.push({ t: 'h', level: under[1]![0] === '=' ? 1 : 2, of: inline(para.splice(0).join(' ')) })
        break
      }
    }
    if (para.length) out.push({ t: 'p', of: inline(para.join('\n')) })
  }
  return out
}

function readList(lines: string[], at: number, depth: number): [Block, number] {
  const first = ITEM.exec(lines[at]!)!
  const ordered = /\d/.test(first[2]!)
  const items: { done: boolean | null; of: Block[] }[] = []
  let i = at
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]!)
    if (!m || /\d/.test(m[2]!) !== ordered || RULE.test(lines[i]!)) break
    const indent = m[1]!.length + m[2]!.length + Math.min(Math.max(m[3]!.length, 1), 4)
    const inner = [m[4]!]
    for (i++; i < lines.length; i++) {
      const l = lines[i]!
      if (!l.trim()) {
        // A gap belongs to the item only if what follows is still inside it.
        let n = i + 1
        while (n < lines.length && !lines[n]!.trim()) n++
        if (n === lines.length || lines[n]!.search(/[^ ]/) < Math.min(indent, 2)) break
        for (; i < n; i++) inner.push('')
        i--
      } else if (/^\s/.test(l) && l.search(/\S/) >= Math.min(indent, 2)) inner.push(l.slice(Math.min(indent, l.search(/\S/))))
      else if (ITEM.test(l) || RULE.test(l) || HEAD.test(l) || FENCE.test(l)) break
      else inner.push(l)
    }
    const box = /^\[([ xX])\] +(.*)$/.exec(inner[0]!)
    if (box) inner[0] = box[2]!
    items.push({ done: box ? box[1] !== ' ' : null, of: depth < 8 ? blocks(inner, depth + 1) : [{ t: 'p', of: inline(inner.join(' ')) }] })
    while (i < lines.length && !lines[i]!.trim() && ITEM.test(lines[i + 1] ?? '')) i++
  }
  return [{ t: 'list', ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items }, i]
}

/** Only addresses that open a page or a file. Never one that runs something. */
export function safeHref(href: string): string | null {
  // Browsers ignore spaces and line breaks inside an address, so they must not hide what it is.
  // oxlint-disable-next-line no-control-regex
  const h = href.replace(/[\x00-\x20]/g, '')
  if (/^(https?|mailto):/i.test(h)) return h
  return /^[a-z][a-z0-9+.-]*:/i.test(h) || /^[\\/]{2}/.test(h) ? null : h
}

export function inline(text: string, depth = 0): Inline[] {
  const out: Inline[] = []
  let plain = ''
  const flush = (): void => {
    if (plain) out.push({ t: 'text', text: plain })
    plain = ''
  }
  const push = (x: Inline): void => {
    flush()
    out.push(x)
  }
  const deeper = (s: string): Inline[] => (depth < 6 ? inline(s, depth + 1) : [{ t: 'text', text: s }])
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (patience < 0 || !/[\\`!<h*_~[\n]/.test(c) || (c === 'h' && !text.startsWith('http', i))) {
      plain += c
      i++
      continue
    }
    const rest = text.slice(i, i + 4000)
    patience -= rest.length
    let m: RegExpExecArray | null = null
    if (c === '\\' && /^\\[!-/:-@[-`{-~]/.test(rest)) {
      plain += text[i + 1]
      i += 2
    } else if (c === '`' && (m = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.exec(rest))) {
      push({ t: 'code', text: m[2]!.replace(/\n/g, ' ').replace(/^ (.*[^ ].*) $/, '$1') })
      i += m[0].length
    } else if (c === '!' && (m = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(rest))) {
      const src = safeHref(m[2]!)
      push(src ? { t: 'image', src, alt: m[1]! } : { t: 'text', text: m[1]! })
      i += m[0].length
    } else if (c === '[' && (m = /^\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/.exec(rest))) {
      const href = safeHref(m[2]!)
      if (href) push({ t: 'link', href, of: deeper(m[1]!) })
      else plain += m[1]
      i += m[0].length
    } else if (c === '<' && (m = /^<(https?:\/\/[^\s<>]+|[\w.+-]+@[\w-]+\.[\w.-]+)>/.exec(rest))) {
      push({ t: 'link', href: m[1]!.includes('://') ? m[1]! : `mailto:${m[1]}`, of: [{ t: 'text', text: m[1]! }] })
      i += m[0].length
    } else if (c === '<' && (m = /^<br\s*\/?>/i.exec(rest))) {
      push({ t: 'br' })
      i += m[0].length
    } else if (c === '<' && (m = /^<(!--[\s\S]*?--|\/?[a-zA-Z][^<>]*)>/.exec(rest))) {
      // Tags are left out. The words between them stay.
      i += m[0].length
    } else if (c === 'h' && !/\w/.test(plain.at(-1) ?? '') && (m = /^https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?'"]/.exec(rest))) {
      push({ t: 'link', href: m[0], of: [{ t: 'text', text: m[0] }] })
      i += m[0].length
    } else if ((c === '*' || c === '_') && (m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest)) && !(c === '_' && /\w/.test(plain.at(-1) ?? ''))) {
      push({ t: 'strong', of: deeper(m[2]!) })
      i += m[0].length
    } else if ((c === '*' || c === '_') && (m = /^([*_])(?=[^\s*_])((?:[^*_\\]|\\.|[*_](?=\w))*?[^\s*_])\1(?!\w)/.exec(rest)) && !(c === '_' && /\w/.test(plain.at(-1) ?? ''))) {
      push({ t: 'em', of: deeper(m[2]!) })
      i += m[0].length
    } else if (c === '~' && (m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(rest))) {
      push({ t: 'del', of: deeper(m[1]!) })
      i += m[0].length
    } else if (c === '\n') {
      if (plain.endsWith('  ') || plain.endsWith('\\')) {
        plain = plain.endsWith('\\') ? plain.slice(0, -1) : plain.trimEnd()
        push({ t: 'br' })
      } else plain += ' '
      i++
    } else {
      plain += c
      i++
    }
  }
  flush()
  return out
}
