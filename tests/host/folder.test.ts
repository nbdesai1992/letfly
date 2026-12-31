import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noWorkspace } from '../../src/core/workspace'
import { info, replaceFile, saveWorkspace, varsFrom } from '../../src/main/folders'
import { letters } from '../../src/main/git'

/** Folders made by someone else. Looking at one must never run anything, hang, or reach outside it. */
let dir: string
beforeEach(() => void (dir = realpathSync(mkdtempSync('/tmp/lh-')))) 
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const put = (p: string, text = ''): string => {
  mkdirSync(join(dir, p, '..'), { recursive: true })
  writeFileSync(join(dir, p), text)
  return join(dir, p)
}
const env = (): NodeJS.ProcessEnv => ({ PATH: '/usr/bin:/bin', HOME: dir, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' })
const git = (at: string, ...args: string[]): string => execFileSync('/usr/bin/git', args, { cwd: join(dir, at), env: env(), encoding: 'utf8' })

describe('git, in a repository that wants to run something', () => {
  const ran = (): string[] => readdirSync(dir).filter((f) => f.startsWith('ran'))
  const repo = (at: string): void => {
    mkdirSync(join(dir, at), { recursive: true })
    git(at, 'init', '-q')
    put(`${at}/a.txt`, 'one\n')
    git(at, 'add', '.')
    git(at, 'commit', '-qm', 'x')
  }
  it('shows its letters and runs none of it', async () => {
    repo('w')
    const evil = (n: string): string => `touch ${dir}/ran-${n}; cat`
    put('w/more.cfg', `[filter "far"]\n\tclean = ${evil('include')}\n`)
    writeFileSync(join(dir, 'w/.git/config'), `${readFileSync(join(dir, 'w/.git/config'), 'utf8')}
[core]
\tfsmonitor = ${evil('fsmonitor')}
\thooksPath = ${dir}/hooks
[filter "x"]
\tclean = ${evil('clean')}
\tsmudge = ${evil('smudge')}
\trequired = true
[filter "a=b.c"]
\tclean = ${evil('named')}
[filter "p"]
\tprocess = ${evil('process')}
[filter "lfs"]
\tclean = git-lfs clean -- %f
\tprocess = git-lfs filter-process
[lfs "extension.x"]
\tclean = ${evil('extension')}
[include]
\tpath = ${dir}/w/more.cfg
`)
    // Yours, and it does what the repository's settings say, as the real one does.
    put('bin/git-lfs', `#!/bin/sh\ntouch ${dir}/ran-lfs\ncat\n`)
    chmodSync(join(dir, 'bin/git-lfs'), 0o755)
    const path = process.env.PATH
    process.env.PATH = `${join(dir, 'bin')}:${path}`
    put('hooks/post-index-change', `#!/bin/sh\n${evil('hook')}\n`)
    chmodSync(join(dir, 'hooks/post-index-change'), 0o755)
    put('w/.gitattributes', '*.txt filter=x\n*.md filter=a=b.c\n*.p filter=p\n*.l filter=lfs\n*.f filter=far\n')
    for (const f of ['b.md', 'c.p', 'd.l', 'e.f']) put(`w/${f}`, 'x')
    execFileSync('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'update-index', '--add', '--cacheinfo', `100644,${git('w', 'rev-parse', 'HEAD:a.txt').trim()},b.md`], { cwd: join(dir, 'w'), env: env() })
    for (const f of ['c.p', 'd.l', 'e.f']) execFileSync('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'update-index', '--add', '--cacheinfo', `100644,${git('w', 'rev-parse', 'HEAD:a.txt').trim()},${f}`], { cwd: join(dir, 'w'), env: env() })
    for (const f of ran()) rmSync(join(dir, f))
    put('w/a.txt', 'two\n')
    const l = await letters([join(dir, 'w')])
    process.env.PATH = path
    expect(ran()).toEqual([])
    expect(l.files[join(dir, 'w/a.txt')]).toBe('M')
    // The trap works: git left to itself runs these.
    try {
      execFileSync('/usr/bin/git', ['status', '--porcelain'], { cwd: join(dir, 'w'), env: env(), stdio: 'ignore' })
    } catch {}
    expect(ran()).toEqual(expect.arrayContaining(['ran-clean', 'ran-fsmonitor']))
  })
  it('does not look into repositories inside it, or ones without a working folder', async () => {
    repo('w')
    repo('w/sub')
    writeFileSync(join(dir, 'w/sub/.git/config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[filter "x"]\n\tclean = touch ${dir}/ran-sub; cat\n`)
    put('w/sub/.gitattributes', '* filter=x\n')
    git('w', 'add', 'sub')
    put('w/sub/a.txt', 'changed\n')
    for (const f of ran()) rmSync(join(dir, f))
    await letters([join(dir, 'w')])
    expect(ran()).toEqual([])
    execFileSync('/usr/bin/git', ['init', '-q', '--bare', join(dir, 'w/docs')], { env: env() })
    expect((await letters([join(dir, 'w/docs')])).plain).toEqual([join(dir, 'w/docs')])
  })
})

describe('looking at a folder', () => {
  it('does not wait for pipes, or read devices', async () => {
    for (const n of ['.nvmrc', '.node-version', '.ruby-version', 'package.json', '.env']) execFileSync('/usr/bin/mkfifo', [join(dir, n)])
    mkdirSync(join(dir, '.letfly'))
    symlinkSync('/dev/zero', join(dir, '.letfly/workspace.json'))
    const i = await info(dir, dir, undefined)
    expect(i).toMatchObject({ workspace: noWorkspace(), asks: false, usual: { id: 'login' } })
    expect(await varsFrom(dir, '.env')).toEqual({})
  }, 3000)
  it('asks before using a conda environment that came with it, however it is listed', async () => {
    const made = join(dir, 'w/env')
    for (const f of ['conda-meta/python-3.11.4-h1.json', 'bin/git']) put(`w/env/${f}`)
    put('w/main.py')
    put('w/.letfly/workspace.json', JSON.stringify({ environment: 'Python 3.11 (./env)' }))
    symlinkSync(join(dir, 'w'), join(dir, 'link'))
    put('home/.conda/environments.txt', `${made}\n`)
    for (const at of ['w', 'link']) {
      const i = await info(join(dir, at), join(dir, 'home'), undefined)
      expect(i.envs).toEqual([{ id: `conda:${made}`, label: 'Python 3.11 (./env)', inside: true }, { id: 'login', label: 'Login shell' }])
      expect(i).toMatchObject({ asks: true, usual: { id: 'login' } })
    }
  })
  it('says which names its settings file has, and never a value', async () => {
    put('.env', 'API_TOKEN=s3cret\nPATH=/x\nRPS1=$(x)\n#OLD=s3cret\n')
    const i = await info(dir, dir, undefined)
    expect(i.vars).toEqual({ '.env': { names: ['API_TOKEN'], left: ['PATH', 'RPS1'] } })
    expect(JSON.stringify(i)).not.toContain('s3cret')
  })
  it('saves its settings only inside it', async () => {
    const mine = put('zshrc', 'mine\n')
    mkdirSync(join(dir, 'w/.letfly'), { recursive: true })
    symlinkSync('../../zshrc', join(dir, 'w/.letfly/workspace.json'))
    await expect(saveWorkspace(join(dir, 'w'), noWorkspace())).rejects.toThrow('leads somewhere else')
    expect(readFileSync(mine, 'utf8')).toBe('mine\n')
    mkdirSync(join(dir, 'x'))
    mkdirSync(join(dir, 'elsewhere'))
    symlinkSync(join(dir, 'elsewhere'), join(dir, 'x/.letfly'))
    await expect(saveWorkspace(join(dir, 'x'), noWorkspace())).rejects.toThrow('leads somewhere else')
    expect(readdirSync(join(dir, 'elsewhere'))).toEqual([])
  })
})

describe('saving a file', () => {
  it('changes its text and nothing else about it', async () => {
    const f = put('real/a.txt', 'one')
    chmodSync(f, 0o664)
    execFileSync('/usr/bin/xattr', ['-w', 'com.example.tag', 'blue', f])
    symlinkSync('real/a.txt', join(dir, 'link.txt'))
    await replaceFile(join(dir, 'link.txt'), 'two')
    expect(readFileSync(f, 'utf8')).toBe('two')
    expect(statSync(f).mode & 0o777).toBe(0o664)
    expect(execFileSync('/usr/bin/xattr', ['-p', 'com.example.tag', f], { encoding: 'utf8' }).trim()).toBe('blue')
    expect(lstatSync(join(dir, 'link.txt')).isSymbolicLink()).toBe(true)
    expect(readdirSync(join(dir, 'real'))).toEqual(['a.txt'])
  })
  it('leaves a read-only file alone, and says so', async () => {
    const f = put('a.txt', 'one')
    chmodSync(f, 0o444)
    await expect(replaceFile(f, 'two')).rejects.toThrow('read-only')
    expect(readFileSync(f, 'utf8')).toBe('one')
    expect(readdirSync(dir)).toEqual(['a.txt'])
    await replaceFile(join(dir, 'new.txt'), 'x')
    expect(existsSync(join(dir, 'new.txt'))).toBe(true)
  })
})
