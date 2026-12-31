import { describe, expect, it } from 'vitest'
import { closeTab, decode, envLines, envValues, gitLetters, kindOf, looksBinary, readTable, whenChanged } from './files'
import { inline, markdown, safeHref, type Block, type Inline } from './markdown'

describe('what kind of file it is', () => {
  it('goes by its name', () => {
    expect(['/a/README.md', '/a/x.HTML', '/a/p.jpeg', '/a/logo.svg', '/a/d.pdf', '/a/t.csv', '/a/.env', '/a/.env.staging', '/a/prod.env', '/a/x.py', '/a/Makefile'].map(kindOf)).toEqual(['markdown', 'html', 'image', 'image', 'pdf', 'csv', 'env', 'env', 'env', 'code', 'code'])
  })
  it('and text is told from the rest', () => {
    expect(looksBinary(new TextEncoder().encode('héllo'))).toBe(false)
    expect(looksBinary(new Uint8Array([80, 75, 3, 0]))).toBe(true)
  })
})

describe('letters in a file', () => {
  const bytes = (...b: number[]): Uint8Array => new Uint8Array(b)
  it('are read as UTF-8, with or without its mark at the start', () => {
    expect(decode(new TextEncoder().encode('café\r\n'))).toEqual({ text: 'café\r\n', odd: false, bom: false })
    expect(decode(bytes(0xef, 0xbb, 0xbf, 0x61))).toEqual({ text: 'a', odd: false, bom: true })
    expect(decode(bytes())).toEqual({ text: '', odd: false, bom: false })
  })
  it('in an older encoding can be read, and are marked so nobody saves over them', () => {
    expect(decode(bytes(0x63, 0x61, 0x66, 0xe9))).toEqual({ text: 'café', odd: true, bom: false })
  })
})

describe('a settings file', () => {
  it('hides values that were commented out, and anything in a comment that looks like a key', () => {
    const lines = envLines('#STRIPE_KEY=sk_live_abc\n # export OLD=\'x y\'\n# TOKEN: abc123\n# note: ask Sam for these\n# was sk_live_51HqyXa9ZzQ before\n## About the database\n#EMPTY=')
    expect(lines.map((l) => l.shown)).toEqual(['#STRIPE_KEY=', ' # export OLD=', '# TOKEN:', '# note: ask Sam for these', '# was •••••••• before', '## About the database', '#EMPTY='])
    expect(lines[0]!.value).toBe('sk_live_abc')
    expect(envValues('#A=1\n#B: 2\nC=3')).toEqual({ C: '3' })
  })
  const text = `# the database\nDATABASE_URL=postgres://u:p@h/db\nexport TOKEN = 'a b'\nKEY="-----BEGIN\nsecond line\nend-----"\n\nlooks like nothing abc123\nPORT=4000 # local`
  it('never shows a value, on any line of it', () => {
    const lines = envLines(text)
    expect(lines.map((l) => l.shown)).toEqual(['# the database', 'DATABASE_URL=', 'export TOKEN =', 'KEY=', '', '', 'PORT='])
    const shown = lines.map((l) => l.shown).join('\n')
    for (const secret of ['postgres', 'a b', 'BEGIN', 'second', 'abc123', '4000']) expect(shown).not.toContain(secret)
    expect(lines[3]!.value).toContain('second line')
  })
  it('gives a program its values', () => {
    expect(envValues(text)).toEqual({ DATABASE_URL: 'postgres://u:p@h/db', TOKEN: 'a b', KEY: '-----BEGIN\nsecond line\nend-----', PORT: '4000' })
    expect(envValues('A="x\\ny \\"z\\""\nB=`t`\nC=\n1BAD=x')).toEqual({ A: 'x\ny "z"', B: 't', C: '' })
  })
})

describe('a table', () => {
  it('handles quotes, commas and line breaks in cells', () => {
    expect(readTable('id,name\n1,"Smith, ""Al"""\n2,"two\nlines"\n\n', ',')).toEqual({ rows: [['id', 'name'], ['1', 'Smith, "Al"'], ['2', 'two\nlines']], more: false })
    expect(readTable('a\tb\r\nc\td', '\t').rows).toEqual([['a', 'b'], ['c', 'd']])
  })
  it('stops when there is enough', () => {
    expect(readTable('1\n2\n3\n4', ',', 2)).toEqual({ rows: [['1'], ['2']], more: true })
    expect(readTable('1\n2\n', ',', 2).more).toBe(false)
  })
})

describe('a file that changes while it is open', () => {
  it('reloads when you have typed nothing, and asks when you have', () => {
    expect(whenChanged({ typed: null, base: 'a', disk: 'a' })).toBe('nothing')
    expect(whenChanged({ typed: null, base: 'a', disk: 'b' })).toBe('reload')
    expect(whenChanged({ typed: 'a', base: 'a', disk: 'b' })).toBe('reload')
    expect(whenChanged({ typed: 'mine', base: 'a', disk: 'b' })).toBe('ask')
    expect(whenChanged({ typed: 'b', base: 'a', disk: 'b' })).toBe('reload')
    expect(whenChanged({ typed: 'mine', base: 'a', disk: null })).toBe('gone')
  })
})

describe('git’s letters', () => {
  it('are the ones VS Code shows', () => {
    const out = [' M src/a.ts', 'M  src/b.ts', '?? new file.md', 'A  added', ' D gone', 'R  to', 'from', 'UU clash', 'AA both', 'MM twice', ' T link', ''].join('\0')
    expect([...gitLetters(out)]).toEqual([['src/a.ts', 'M'], ['src/b.ts', 'M'], ['new file.md', 'U'], ['added', 'A'], ['gone', 'D'], ['to', 'R'], ['clash', 'C'], ['both', 'C'], ['twice', 'M'], ['link', 'M']])
    expect(gitLetters('').size).toBe(0)
  })
})

describe('closing a tab', () => {
  it('moves to the one that takes its place', () => {
    expect(closeTab(['a', 'b', 'c'], 'b', 'b')).toEqual({ tabs: ['a', 'c'], tab: 'c' })
    expect(closeTab(['a', 'b'], 'b', 'b')).toEqual({ tabs: ['a'], tab: 'a' })
    expect(closeTab(['a', 'b'], 'a', 'b')).toEqual({ tabs: ['a'], tab: 'a' })
    expect(closeTab(['a'], 'a', 'a')).toEqual({ tabs: [], tab: null })
  })
})

/** A tree as short text, so a test can be read. */
const say = (x: Inline): string => ('of' in x ? `${x.t}(${x.of.map(say).join('')}${x.t === 'link' ? `|${x.href}` : ''})` : x.t === 'image' ? `image(${x.alt}|${x.src})` : x.t === 'code' ? `code(${x.text})` : x.t === 'br' ? '/' : x.text)
const line = (s: string): string => inline(s).map(say).join('')
const tree = (b: Block): string => {
  switch (b.t) {
    case 'h': return `h${b.level} ${b.of.map(say).join('')}`
    case 'p': return b.of.map(say).join('')
    case 'code': return `[${b.lang}] ${b.text}`
    case 'quote': return `> ${b.of.map(tree).join(' ; ')}`
    case 'hr': return '---'
    case 'list': return b.items.map((x, i) => `${b.ordered ? b.start + i : '-'}${x.done === null ? '' : x.done ? ' [x]' : ' [ ]'} ${x.of.map(tree).join(' ; ')}`).join(' , ')
    case 'table': return [b.head, ...b.rows].map((r) => r.map((c) => c.map(say).join('')).join(' | ')).join(' / ')
  }
}
const doc = (s: string): string[] => markdown(s).map(tree)

describe('Markdown', () => {
  it('reads the usual blocks', () => {
    expect(doc('# One #\n\nTwo\nlines\n\nThree\n===\n\n- a\n- b\n  - c\n\n  more b\n- [x] done\n- [ ] not\n\n3. x\n4. y\n\n> quoted\n> - list\n\n***\n\n```js\na < b\n```\n\n    indented')).toEqual([
      'h1 One', 'Two lines', 'h1 Three', '- a , - b ; - c ; more b , - [x] done , - [ ] not', '3 x , 4 y', '> quoted ; - list', '---', '[js] a < b', '[] indented'
    ])
    expect(doc('---\ntitle: x\n---\nHello')).toEqual(['Hello'])
    expect(doc('| a | b |\n|---|:-:|\n| 1 | 2 \\| 3 |\n| only |')).toEqual(['a | b / 1 | 2 | 3 / only | '])
    expect(doc('text\n# head\nmore\n```\nopen to the end')).toEqual(['text', 'h1 head', 'more', '[] open to the end'])
    expect(doc('')).toEqual([])
  })
  it('reads the usual marks', () => {
    expect(line('**bold** *it* _it_ ~~no~~ `a*b*` snake_case_name 2*3*4')).toBe('strong(bold) em(it) em(it) del(no) code(a*b*) snake_case_name 2*3*4')
    expect(line('**a *b* c** [t `x`](/u "T") ![pic](a.png) <https://x.y> me@x.y')).toBe('strong(a em(b) c) link(t code(x)|/u) image(pic|a.png) link(https://x.y|https://x.y) me@x.y')
    expect(line('see https://x.y/a_b?c=1. \\*not\\* end  \nnext <me@x.y>')).toBe('see link(https://x.y/a_b?c=1|https://x.y/a_b?c=1). *not* end/next link(me@x.y|mailto:me@x.y)')
  })
  it('makes nothing that could run', () => {
    expect(line('<script>alert(1)</script><b onclick=x>hi</b><!-- no -->')).toBe('alert(1)hi')
    expect(line('[x](javascript:alert(1)) ![y](data:text/html,x)')).not.toMatch(/link|image/)
    expect([safeHref('java\nscript:x'), safeHref('JAVASCRIPT:x'), safeHref('file:///etc'), safeHref('//evil'), safeHref('vscode://x'), safeHref('/\\evil')]).toEqual([null, null, null, null, null, null])
    expect([safeHref('https://a'), safeHref('docs/a.md'), safeHref('#top'), safeHref('mailto:a@b')]).toEqual(['https://a', 'docs/a.md', '#top', 'mailto:a@b'])
  })
  it('is quick on hostile text', () => {
    const t0 = performance.now()
    for (const s of ['*a '.repeat(20_000), '['.repeat(20_000), '`'.repeat(20_000) + 'x', '> '.repeat(5000) + 'x', '- '.repeat(5000), '**'.repeat(20_000), '<a '.repeat(20_000), '| '.repeat(5000) + '\n|-|\n']) markdown(s)
    expect(performance.now() - t0).toBeLessThan(4000)
  })
})

describe('a very long file', () => {
  it('is read in a moment, whatever is in it', () => {
    const t = performance.now()
    const deep = Array.from({ length: 30 }, (_, i) => `${'  '.repeat(i)}- x`).join('\n')
    for (const text of [`- a\n${'\n'.repeat(100_000)}  b`, `- a\n${'\n'.repeat(100_000)}b`, '- a\n\n'.repeat(20_000), deep, '> '.repeat(5000), '['.repeat(20_000), '`'.repeat(20_000), `# ${' '.repeat(20_000)}\u2028x`, `# ${'# '.repeat(20_000)}x`, `a|b\n${'- '.repeat(20_000)}x`]) markdown(text)
    expect(performance.now() - t).toBeLessThan(1500)
    // Whatever a file repeats, up to the largest that is drawn.
    for (const bit of ['h', '*a', '_a_ ', '[a](', '![', '<a', '`a', '~~a', '\\\n', 'http://a ', '**a', '- ', '> - ', '|', '# ', '  \n', '1. ', '\u2028']) {
      const from = performance.now()
      markdown(bit.repeat(Math.floor(1_000_000 / bit.length)))
      expect(performance.now() - from, bit).toBeLessThan(2500)
    }
    expect(['# A #', '# A#', '#', '## B ##  ', '# # #', '#C'].map((l) => markdown(l)[0])).toEqual([{ t: 'h', level: 1, of: [{ t: 'text', text: 'A' }] }, { t: 'h', level: 1, of: [{ t: 'text', text: 'A#' }] }, { t: 'h', level: 1, of: [] }, { t: 'h', level: 2, of: [{ t: 'text', text: 'B' }] }, { t: 'h', level: 1, of: [{ t: 'text', text: '#' }] }, { t: 'p', of: [{ t: 'text', text: '#C' }] }])
    expect(markdown('- a\n\n\n  b\n\nc')).toHaveLength(2)
  })
})
