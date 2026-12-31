import type { Note } from './agent'
import { cut } from './names'

/** Four bullets at most, short enough to take in at a glance. */
export const BULLET = 40
const MOST = 4

const clean = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .filter((x): x is string => typeof x === 'string')
    // oxlint-disable-next-line no-control-regex
    .map((x) => cut(x.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/[*`#]+/g, '').replace(/[.;]\s*$/, ''), BULLET))
    .filter(Boolean)

/** Makes any note fit. The newest things done matter most, and the first things next. */
export function fitNote(raw: { done?: unknown; next?: unknown } | null | undefined): Note | null {
  const done = clean(raw?.done)
  const next = clean(raw?.next)
  if (!done.length && !next.length) return null
  const forNext = Math.min(next.length, Math.max(2, MOST - done.length))
  const forDone = Math.min(done.length, MOST - forNext)
  return { done: done.slice(-forDone || done.length), next: next.slice(0, forNext) }
}
