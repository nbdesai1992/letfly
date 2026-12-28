/** A path as a person would type it, with awkward characters escaped, like dropping a file on Terminal. */
export function shellPath(path: string): string {
  // A line break cannot be escaped with a backslash, so those rare names are quoted whole.
  if (/[\n\r]/.test(path)) return `$'${path.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`
  return path.replace(/([^A-Za-z0-9_\-./~,:@%+=\u0080-\uffff])/g, '\\$1')
}

export const shellPaths = (paths: string[]): string => paths.map(shellPath).join(' ') + ' '

/** Text as one argument, safe whatever is in it. */
export const shellArg = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

/** The line that starts Claude Code, with a first message if there is one. */
export function claudeLine(message: string): string {
  const m = message.trim()
  // Line breaks would press Enter early if typed at a prompt.
  return m ? `claude ${m.includes('\n') ? `$'${m.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'` : shellArg(m)}` : 'claude'
}
