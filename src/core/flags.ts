/** Options of `claude` that belong to the session, and go along when it is started again. */
const ONE = ['--model', '--fallback-model', '--permission-mode', '--agent', '--agents', '--effort', '--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file', '--settings', '--setting-sources']
const MANY = ['--add-dir', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--tools', '--mcp-config', '--plugin-dir', '--betas']
const NONE = ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--strict-mcp-config', '--verbose', '--chrome', '--no-chrome', '--ide', '--disable-slash-commands']
/** These say which conversation to open, and that is known already. */
const WHICH: Record<string, 0 | 1> = { '-c': 0, '--continue': 0, '-r': 1, '--resume': 1, '--session-id': 1, '--fork-session': 0, '--from-pr': 1, '-n': 1, '--name': 1, '-w': 1, '--worktree': 1 }

/** The words of the last command on the line, or null when it needs a shell to know what they are. */
function words(line: string): string[] | null {
  let out: string[] = []
  let word: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === "'") {
      const end = line.indexOf("'", i + 1)
      if (end < 0) return null
      word = (word ?? '') + line.slice(i + 1, end)
      i = end
    } else if (c === '"') {
      word ??= ''
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length || '$`!'.includes(line[i]!)) return null
        if (line[i] === '\\' && '"\\$`'.includes(line[i + 1] ?? ' ')) i++
        word += line[i]
      }
    } else if (c === '\\') {
      if (++i >= line.length) return null
      if (line[i] !== '\n') word = (word ?? '') + line[i]
    } else if (c === ';' || (c === '&' && line[i + 1] === '&')) {
      if (c === '&') i++
      ;[out, word] = [[], null]
    } else if (/\s/.test(c)) {
      if (word !== null) out.push(word)
      word = null
    } else if ('$`|&<>(){}*?[]!'.includes(c) || (word === null && (c === '~' || c === '#'))) return null
    else word = (word ?? '') + c
  }
  if (word !== null) out.push(word)
  return out
}

/**
 * The options a running `claude` was started with, to start it again the same way.
 * `lost` means there was something here that could not be carried over, which is worth saying.
 */
export function keptFlags(command: string | null): { args: string[]; lost: boolean } {
  if (!command) return { args: [], lost: false }
  const all = words(command.trim())
  if (!all) return { args: [], lost: true }
  let lost = false
  while (all.length && /^[A-Za-z_]\w*=/.test(all[0]!)) {
    all.shift()
    lost = true
  }
  // Another word may stand for claude and any number of options.
  if (!/(^|\/)claude$/.test(all.shift() ?? '')) return { args: [], lost: true }
  const args: string[] = []
  const value = (i: number): boolean => i < all.length && !all[i]!.startsWith('-')
  for (let i = 0; i < all.length; i++) {
    const w = all[i]!
    if (w === '--') break
    // The first message is part of the conversation by now.
    if (!w.startsWith('-')) continue
    const name = w.split('=')[0]!
    if (w.includes('=') && [...ONE, ...MANY].includes(name)) args.push(w)
    else if (NONE.includes(w)) args.push(w)
    else if (ONE.includes(w) && i + 1 < all.length) args.push(w, all[++i]!)
    else if (MANY.includes(w)) {
      args.push(w)
      while (value(i + 1)) args.push(all[++i]!)
    } else if (name in WHICH) {
      if (WHICH[name] && !w.includes('=') && value(i + 1)) i++
    } else lost = true
  }
  return { args, lost }
}
