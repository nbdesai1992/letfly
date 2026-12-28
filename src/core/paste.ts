/* oxlint-disable no-control-regex */
const CONTROL = /[\x00-\x1f\x7f-\x9f]/

const hex = (c: string): string => [...new TextEncoder().encode(c)].map((b) => `\\x${b.toString(16).padStart(2, '0')}`).join('')

/** $'...' as zsh and bash read it. Quotes and "!" are spelled out too, because bash looks for history in them first. */
const dollar = (s: string): string => `$'${s.replace(/\\/g, '\\\\').replace(/[\x00-\x1f\x7f-\x9f'!]/g, (c) => (c === '\n' ? '\\n' : hex(c)))}'`

/**
 * Pasted text with control characters taken out. A web page can put anything on the
 * clipboard, including the code that ends a paste early, after which the rest would run.
 */
export const safePaste = (text: string): string => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')

/** A path as a person would type it, with awkward characters escaped, like dropping a file on Terminal. */
export function shellPath(path: string): string {
  // Line breaks and other control characters cannot be escaped with a backslash, so those rare names are quoted whole.
  if (CONTROL.test(path)) return dollar(path)
  return path.replace(/([^A-Za-z0-9_\-./~,:@%+=\u0080-\uffff])/g, '\\$1')
}

export const shellPaths = (paths: string[]): string => paths.map(shellPath).join(' ') + ' '

/** Text as one argument, safe whatever is in it. fish has its own rules for quotes. */
export function shellArg(text: string, shell = 'zsh'): string {
  if (shell === 'fish') return `'${text.replace(/[\\']/g, '\\$&').replace(/\n/g, "'\\n'")}'`
  return CONTROL.test(text) ? dollar(text) : `'${text.replace(/'/g, `'\\''`)}'`
}

/** The line that starts Claude Code, with a first message if there is one. It never holds a raw line break. */
export function claudeLine(message: string, shell = 'zsh'): string {
  const m = safePaste(message.replace(/\r\n?/g, '\n')).trim()
  return m ? `claude ${shellArg(m, shell)}` : 'claude'
}
