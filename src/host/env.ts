import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { userInfo } from 'node:os'
import { BRAND } from '../brand'

/**
 * What a shell starts with. Built from a short list instead of copied, so
 * nothing about the app, Electron or whoever launched it leaks in.
 */
const KEEP = ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'SSH_AUTH_SOCK', '__CF_USER_TEXT_ENCODING', 'DISPLAY']

export function baseEnv(from: NodeJS.ProcessEnv, version: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of KEEP) if (from[k]) env[k] = from[k]!
  for (const k of Object.keys(from)) if (k.startsWith('LC_') && from[k]) env[k] = from[k]!
  env.LANG = from.LANG && /utf-?8/i.test(from.LANG) ? from.LANG : 'en_US.UTF-8'
  env.PATH = '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = BRAND.name
  env.TERM_PROGRAM_VERSION = version
  return env
}

export function loginShell(from: NodeJS.ProcessEnv): string {
  for (const s of [userInfo().shell, from.SHELL, '/bin/zsh']) if (s && existsSync(s)) return s
  return '/bin/sh'
}

export interface ShellStart {
  args: string[]
  env: Record<string, string>
  /** True when our setup file will report the folder and commands. */
  marks: boolean
}

/** How to start each shell so it loads the person's own files, then ours. */
export function shellStart(shell: string, dir: string, nonce: string, bin: string, from: NodeJS.ProcessEnv): ShellStart {
  const ours = { LETFLY_NONCE: nonce, LETFLY_BIN: bin, LETFLY_SHELL: dir }
  switch (basename(shell)) {
    case 'zsh':
      // Any ZDOTDIR we inherited belongs to whatever terminal launched us. The person's
      // own is set in their .zshenv, which our file loads.
      return { args: ['-l'], env: { ...ours, ZDOTDIR: join(dir, 'zsh') }, marks: true }
    case 'bash':
      return { args: ['--rcfile', join(dir, 'bash', 'letfly.bash'), '-i'], env: ours, marks: true }
    case 'fish':
      return {
        args: ['-l'],
        env: {
          ...ours,
          LETFLY_XDG_DATA_DIRS: from.XDG_DATA_DIRS ?? '',
          XDG_DATA_DIRS: [dir, from.XDG_DATA_DIRS || '/usr/local/share:/usr/share'].join(':')
        },
        marks: true
      }
    default:
      return { args: ['-l'], env: {}, marks: false }
  }
}
