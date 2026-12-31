/**
 * What to write down about an unexpected error: its kind and where in the code it
 * happened. Never its message, which could hold a path or something someone typed.
 * Null for the one known error that means nothing.
 */
export function describe(e: unknown): string | null {
  if (!(e instanceof Error)) return typeof e
  const code = 'code' in e ? String(e.code) : ''
  const frames = (e.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l))
  // Node throws this when output arrives in the instant after we close a connection on purpose. It is already closed.
  if (code === 'ERR_OUT_OF_RANGE' && frames.length > 0 && frames.every((l) => l.includes('node:')) && frames.some((l) => l.includes('onStreamRead'))) return null
  return [`${e.name}${code && ` ${code}`}`, ...frames.slice(0, 8).map((l) => l.trim().replace(/\((?:file:\/\/)?\/.*\/(?=[^/]+\/[^/]+\))/, '('))].join('\n  ')
}
