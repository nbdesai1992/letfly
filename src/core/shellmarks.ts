/**
 * What our shell setup tells the host, sent as escape sequences the person never sees.
 * The same family of sequences VS Code and other terminals use.
 */

export type Mark =
  | { kind: 'prompt' }
  | { kind: 'command'; text: string }
  | { kind: 'started' }
  | { kind: 'finished'; code: number | null }
  | { kind: 'cwd'; path: string }

/** Undo the escaping done in the shell scripts. */
export function unescapeMark(s: string): string {
  return s.replace(/\\(\\|x([0-9a-fA-F]{2}))/g, (_, all: string, hex?: string) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : all
  )
}

/** OSC 133: where a prompt or a command begins and ends. */
export function parse133(payload: string): Mark | null {
  const [kind, arg] = payload.split(';')
  if (kind === 'A') return { kind: 'prompt' }
  if (kind === 'C') return { kind: 'started' }
  if (kind === 'D') {
    const code = arg === undefined || arg === '' ? null : Number(arg)
    return { kind: 'finished', code: Number.isInteger(code) ? code : null }
  }
  return null
}

/**
 * OSC 633: everything our own shell setup says. The nonce proves the message came
 * from there and not from a file someone printed, or a shell on another machine.
 */
export function parse633(payload: string, nonce: string): Mark | null {
  const parts = payload.split(';')
  if (parts[0] === 'A' || parts[0] === 'C') return parts[1] === nonce ? parse133(parts[0]) : null
  if (parts[0] === 'D') return parts[2] === nonce ? parse133(`D;${parts[1]}`) : null
  if (parts[0] === 'E') {
    if (parts[2] !== nonce) return null
    return { kind: 'command', text: unescapeMark(parts[1] ?? '') }
  }
  if (parts[0] === 'P' && parts[1]?.startsWith('Cwd=')) {
    if (parts[2] !== nonce) return null
    const path = unescapeMark(parts[1].slice(4))
    return path.startsWith('/') ? { kind: 'cwd', path } : null
  }
  return null
}

/** OSC 7: a folder as a file URL, which other shells and tools send on their own. */
export function parse7(payload: string, hostname: string): Mark | null {
  const m = /^file:\/\/([^/]*)(\/.*)$/.exec(payload)
  if (!m) return null
  const host = m[1]!.toLowerCase()
  const here = hostname.toLowerCase()
  // A folder on another machine, over ssh, is not a folder here.
  if (host && host !== 'localhost' && host !== here && host !== here.split('.')[0]) return null
  try {
    return { kind: 'cwd', path: decodeURIComponent(m[2]!) }
  } catch {
    return null
  }
}
