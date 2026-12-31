import { describe, expect, it } from 'vitest'
import { ago, cut, folderName, inside, rootOf, tilde, under, type Named } from './names'
import { arrange, badName, baseName, iconFor, join, litFolder, parent, rowFor, wouldRun } from './tree'
import { claudeLine, safePaste, shellArg, shellPath, shellPaths } from './paste'
import { freshState, leftLine, readState, restartedLine, switchedLine } from './state'
import { commandFor, SHORTCUTS, type Command, type Key } from './keys'

const H = '/Users/me'

describe('names', () => {
  it('are the folder a terminal is in', () => {
    expect(folderName('/Users/me/code/blog', H)).toBe('blog')
    expect(folderName('/Users/me/code/blog/', H)).toBe('blog')
    expect(folderName(H, H)).toBe('~')
    expect(folderName('/', H)).toBe('/')
    expect(folderName('/tmp/a b', H)).toBe('a b')
  })
  it('say which project a subfolder is in', () => {
    const roots = ['/Users/me/code/blog', '/Users/me/code']
    expect(inside('/Users/me/code/blog/_posts', roots, H)).toBe('blog')
    expect(inside('/Users/me/code/blog', roots, H)).toBeNull()
    expect(inside('/etc', roots, H)).toBeNull()
    expect(rootOf('/Users/me/code/blogger', ['/Users/me/code/blog'])).toBeNull()
  })
  it('shorten the home folder, long text and time', () => {
    expect(tilde('/Users/me/x', H)).toBe('~/x')
    expect(tilde('/Users/me', H)).toBe('~')
    expect(tilde('/Users/mel', H)).toBe('/Users/mel')
    expect(cut('a  b\nc')).toBe('a b c')
    expect(cut('x'.repeat(40), 10)).toBe('xxxxxxxxx…')
    expect([20_000, 5 * 60_000, 62 * 60_000, 120 * 60_000, 50 * 3_600_000].map(ago)).toEqual(['now', '5m', '1h 2m', '2h', '2d'])
  })
})

describe('the folder tree', () => {
  it('puts folders first, counts numbers properly and hides what VS Code hides', () => {
    const list = ['b.txt', '.git', 'File10', 'file2', '.env', '.DS_Store'].map((name) => ({ name, dir: name === '.git' })).concat({ name: 'src', dir: true }, { name: 'Docs', dir: true })
    expect(arrange(list).map((e) => e.name)).toEqual(['Docs', 'src', '.env', 'b.txt', 'file2', 'File10'])
  })
  it('refuses names that cannot work', () => {
    const here = [{ name: 'Readme.md', dir: false }]
    expect(badName('', here)).toBeTruthy()
    expect(badName('../x', here)).toBeTruthy()
    expect(badName('/x', here)).toBeTruthy()
    expect(badName('a//b', here)).toBeTruthy()
    expect(badName('readme.md', here)).toContain('already exists')
    expect(badName('x'.repeat(256), here)).toBeTruthy()
    expect(badName('new.md', here)).toBeNull()
    expect(badName('deep/er/new.md', here)).toBeNull()
  })
  it('lights the line of the folder holding the selection', () => {
    expect(litFolder('/a/b', true, true)).toBe('/a/b')
    expect(litFolder('/a/b', true, false)).toBe('/a')
    expect(litFolder('/a/b.txt', false, false)).toBe('/a')
    expect(litFolder(null, false, false)).toBeNull()
  })
  it('handles paths and icons', () => {
    expect(join('/', 'a')).toBe('/a')
    expect(join('/a', 'b')).toBe('/a/b')
    expect(parent('/a/b')).toBe('/a')
    expect(parent('/a')).toBe('/')
    expect(baseName('/a/b.c')).toBe('b.c')
    expect(['.env', 'package.json', 'a.svg', 'x.csv', 'a.py', 'notes.md', 'Dockerfile'].map(iconFor)).toEqual(['gear', 'gear', 'pic', 'grid', 'code', 'text', 'gear'])
  })
})

describe('paths dropped on a terminal', () => {
  it('are escaped the way a person would type them', () => {
    expect(shellPath('/a/b c/é (1)&.png')).toBe('/a/b\\ c/é\\ \\(1\\)\\&.png')
    expect(shellPath("/it's")).toBe("/it\\'s")
    expect(shellPath('/a\nb')).toBe("$'/a\\nb'")
    expect(shellPaths(['/a', '/b c'])).toBe('/a /b\\ c ')
  })
  it('and first messages stay one argument', () => {
    expect(shellArg("it's $HOME")).toBe(`'it'\\''s $HOME'`)
    expect(claudeLine('  ')).toBe('claude')
    expect(claudeLine('fix `it`')).toBe("claude 'fix `it`'")
    expect(claudeLine("one\ntwo's!")).toBe("claude $'one\\ntwo\\x27s\\x21'")
    expect(claudeLine("a\r\nb\\'c", 'fish')).toBe("claude 'a'\\n'b\\\\\\'c'")
    expect(claudeLine('x\x1b[201~\x03y')).toBe("claude 'x[201~y'")
  })
  it('never let a paste end itself early', () => {
    expect(safePaste('safe\x1b[201~rm -rf /\r\n\tok\x9b201~\x07')).toBe('safe[201~rm -rf /\r\n\tok201~')
    expect(safePaste('é 日本 👩‍💻')).toBe('é 日本 👩‍💻')
  })
  it('spell out control characters in a file name', () => {
    expect(shellPath('/a\x1b[201~b')).toBe("$'/a\\x1b[201~b'")
    expect(shellPath('/a\x85')).toBe("$'/a\\xc2\\x85'")
  })
})

describe('saved state', () => {
  it('survives a round trip', () => {
    const s = freshState()
    s.roots = ['/a']
    s.desk.cols = [['x'], ['y']]
    s.desk.bg = ['z']
    s.terms.x = { cwd: '/a', shell: 'zsh', task: 'fix it' }
    s.window = { x: 5, y: 6, width: 1500, height: 950, full: true }
    s.side = null
    expect(readState(JSON.parse(JSON.stringify(s)))).toEqual(s)
  })
  it('keeps what makes sense from a damaged file', () => {
    expect(readState(null)).toEqual(freshState())
    expect(readState('nonsense')).toEqual(freshState())
    const s = readState({ roots: ['/a', 5, '/a', 'relative'], side: 'what', settings: { fontSize: 999, optionIsMeta: 'yes' }, window: { width: 3 }, desk: { cols: ['x', ['a', 2]], split: { x: 9 } }, terms: { a: { cwd: '/x' }, b: 7 } })
    expect(s.roots).toEqual(['/a'])
    expect(s.side).toBe('terms')
    const t = readState({ tabs: ['/a', '/a', 3, 'x', '/b'], tab: '/b', agreed: { '/w': { env: 'venv:.venv', start: '[1]', x: 1 }, w: {}, '/z': 5 }, terms: { a: { cwd: '/x', env: 'node:v22', file: '.env', task: 4 } } })
    expect([t.tabs, t.tab, t.agreed, t.terms.a]).toEqual([['/a', '/b'], '/b', { '/w': { env: 'venv:.venv', start: '[1]' }, '/z': {} }, { cwd: '/x', shell: '', env: 'node:v22', file: '.env' }])
    expect(readState({ tabs: ['/a'], tab: '/gone' }).tab).toBe('/a')
    expect(switchedLine('Node 22', '.env')).toContain('Started again in Node 22, with .env')
    expect(switchedLine('Login shell', null)).not.toContain('with')
    expect(switchedLine('Node 22', '.env', { never: ['PATH'], fresh: ['NEW'] }, true)).toMatch(/could not be carried over[\s\S]*PATH in \.env would change how programs run, so it was left out[\s\S]*NEW is new in \.env since you chose it/)
    expect(leftLine('.env', { never: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], fresh: [] })).toContain('A, B, C, D, E, F and 2 more in .env')
    expect(leftLine('.env', { never: [], fresh: [] })).toBe('')
    expect(readState({ agreed: { '/a': { files: { '.env': ['A', 1], x: 'y' } } } }).agreed).toEqual({ '/a': { files: { '.env': ['A'], x: [] } } })
    expect(readState({ agreed: { '/a': { env: 'x', label: 'X', over: '', start: '[]', no: 'n', other: 1 }, b: {} } }).agreed).toEqual({ '/a': { env: 'x', label: 'X', over: '', start: '[]', no: 'n' } })
    expect(readState({ terms: { a: { cwd: '/x', env: 'e', envAt: '/p', file: '.env', fileAt: '/q' } } }).terms.a).toEqual({ cwd: '/x', shell: '', env: 'e', envAt: '/p', file: '.env', fileAt: '/q' })
    expect(s.settings).toEqual({ fontSize: 28, shell: '', optionIsMeta: true, notify: true, badge: true, record: true, updates: true })
    expect(s.window.width).toBe(1100)
    expect(s.desk.cols).toEqual([['a']])
    expect(s.desk.split.x).toBe(0.8)
    expect(s.terms).toEqual({ a: { cwd: '/x', shell: '' } })
  })
  it('says plainly that nothing was run again', () => {
    expect(restartedLine(new Date(2026, 11, 28, 14, 5))).toMatch(/Restarted Dec 28, 2:05.PM\. Nothing was run again\./)
  })
})

describe('shortcuts', () => {
  const key = (code: string, o: Partial<Key> = {}): Key => ({ code, meta: false, ctrl: false, alt: false, shift: false, ...o })
  it('are found with Command', () => {
    expect(commandFor(key('KeyB', { meta: true }))).toBe('side')
    expect(commandFor(key('KeyB', { meta: true, shift: true }))).toBe('background')
    expect(commandFor(key('Backquote', { ctrl: true, shift: true }))).toBe('new-here')
    expect(commandFor(key('Equal', { meta: true, shift: true }))).toBe('bigger')
  })
  it('never take a key that belongs to the terminal', () => {
    for (const code of ['KeyB', 'KeyJ', 'Backslash', 'KeyC', 'KeyK', 'Digit1', 'Escape', 'Backquote', 'KeyE', 'KeyW']) {
      expect(commandFor(key(code))).toBeNull()
      expect(commandFor(key(code, { ctrl: true }))).toBeNull()
      expect(commandFor(key(code, { alt: true }))).toBeNull()
      expect(commandFor(key(code, { shift: true }))).toBeNull()
    }
    expect(commandFor(key('Escape', { meta: true }))).toBeNull()
    expect(commandFor(key('KeyB', { meta: true, ctrl: true }))).toBeNull()
  })
  it('do not clash with each other', () => {
    const seen = new Set(Object.values(SHORTCUTS).map((s) => s.show))
    expect(seen.size).toBe(Object.keys(SHORTCUTS).length)
    for (const [name, s] of Object.entries(SHORTCUTS)) expect(commandFor(key(s.code, { meta: !s.ctrl, ctrl: !!s.ctrl, shift: !!s.shift }))).toBe(name as Command)
  })
})

describe('where a terminal shows in the folder tree', () => {
  it('is the deepest folder you can see on the way to it', () => {
    const roots = ['/w/blog', '/w/shop']
    expect(rowFor('/w/blog/a/b', roots, [])).toBe('/w/blog')
    expect(rowFor('/w/blog/a/b', roots, ['/w/blog'])).toBe('/w/blog/a')
    expect(rowFor('/w/blog/a/b', roots, ['/w/blog', '/w/blog/a'])).toBe('/w/blog/a/b')
    expect(rowFor('/w/blog', roots, ['/w/blog'])).toBe('/w/blog')
    expect(rowFor('/elsewhere', roots, [])).toBeNull()
    expect(rowFor('/etc/x', ['/'], ['/'])).toBe('/etc')
  })
})

describe('files that do something when opened', () => {
  it('are told from files that show something', () => {
    for (const f of ['/a/x.command', '/a/X.APP', '/a/readme.terminal', '/a/x.inetloc', '/a/x.mpkg']) expect(wouldRun(f)).toBe(true)
    for (const f of ['/a/x.md', '/a/app', '/a/x.app/notes.txt', '/a/tool.py']) expect(wouldRun(f)).toBe(false)
  })
})

describe('two terminals in one folder', () => {
  const t = (id: string, o: Partial<Named> = {}): Named => ({ id, cwd: '/w/blog', shell: 'zsh', running: null, last: null, createdAt: Number(id.slice(1)), ...o })
  it('are told apart by what they run, were started for, or ran last', () => {
    expect(under([t('t1', { running: 'npm run dev' }), t('t2', { task: 'Fix the typo', last: 'claude' }), t('t3', { last: 'git status' }), t('t4')])).toEqual({ t1: 'npm run dev', t2: 'Fix the typo', t3: 'git status', t4: 'zsh' })
  })
  it('are counted, oldest first, when nothing else differs', () => {
    expect(under([t('t9'), t('t2'), t('t5', { cwd: '/w/blog/' })])).toEqual({ t2: 'zsh', t5: 'zsh (2)', t9: 'zsh (3)' })
    expect(under([t('t1'), t('t2', { cwd: '/w/other' })])).toEqual({ t1: 'zsh', t2: 'zsh' })
  })
})
