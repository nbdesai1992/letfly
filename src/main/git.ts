import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { gitLetters, type Letter } from '../core/files'

/**
 * A repository can name programs for git to run, and it may have come from someone else.
 * Looking at a folder must never run one, so everything a plain look could start is turned off.
 */
const OFF: [string, string][] = [['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null'], ['safe.bareRepository', 'explicit'], ['protocol.allow', 'never'], ['core.pager', 'cat']]

const git = (dir: string, off: [string, string][], ...args: string[]): Promise<string | null> =>
  new Promise((ok) => {
    // Through the environment, since a name with = in it could not be turned off on the command line.
    const settings = Object.fromEntries(off.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]]))
    const env = { ...process.env, ...settings, GIT_CONFIG_COUNT: String(off.length), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
    execFile('/usr/bin/git', args, { cwd: dir, maxBuffer: 32 * 1024 * 1024, timeout: 8000, env }, (e, out) => ok(e ? null : out))
  })

/**
 * Every filter there is, to be turned off by name. Your own ones too, git-lfs included: a repository can
 * tell git-lfs to run something else. A large file that was touched but not changed may show an M for it.
 * Null when they cannot be known.
 */
async function filters(dir: string): Promise<[string, string][] | null> {
  const out = await git(dir, OFF, 'config', '--includes', '--null', '--name-only', '--list')
  return out === null ? null : [...new Set(out.split('\0'))].filter((n) => /^filter\..*\.(clean|process|required)$/s.test(n)).map((n) => [n, n.endsWith('required') ? 'false' : ''])
}

/** Letters for every changed file under these folders, and which folders have no repository. */
export async function letters(roots: string[]): Promise<{ files: Record<string, Letter>; plain: string[] }> {
  const files: Record<string, Letter> = {}
  const plain: string[] = []
  await Promise.all(
    roots.map(async (root) => {
      const top = (await git(root, OFF, 'rev-parse', '--show-toplevel'))?.trim()
      if (!top) return void plain.push(root)
      const own = await filters(root)
      if (!own) return
      // Repositories inside this one have settings of their own, and are not looked into.
      const out = await git(root, [...OFF, ...own], 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all', '--', '.')
      if (out === null) return
      // git gives the real path. The folder may have been opened through a link.
      const real = await realpath(root).catch(() => root)
      for (const [p, letter] of gitLetters(out)) {
        const full = join(top, p)
        files[full.startsWith(`${real}/`) ? join(root, full.slice(real.length + 1)) : full] = letter
      }
    })
  )
  return { files, plain }
}
