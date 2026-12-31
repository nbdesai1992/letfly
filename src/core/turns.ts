import type { Agent } from './agent'

/** What the list, the button and the badge say. One place, so they never disagree. */
export interface Turn {
  id: string
  running: string | null
  agent: Agent | null
  rang: number | null
}

/** The mark beside a terminal. */
export type Mark = 'work' | 'ask' | 'back' | 'read' | 'idle'

export function markOf(t: Turn): Mark {
  if (t.agent) return t.agent.st === 'ready' || t.agent.st === 'done' ? 'idle' : t.agent.st
  if (t.rang !== null) return 'back'
  return t.running ? 'work' : 'idle'
}

const since = (t: Turn): number => t.agent?.at ?? t.rang ?? 0

/** Whose turn it is to be looked at: first those that need you, in desk order, then the longest finished. */
export function queue(all: Turn[]): string[] {
  return [
    ...all.filter((t) => markOf(t) === 'ask'),
    ...all.filter((t) => markOf(t) === 'back').sort((a, b) => since(a) - since(b))
  ].map((t) => t.id)
}

/** Where the Next button goes. When nothing is new, it goes round the ones you have read and not answered. */
export function nextUp(all: Turn[], current: string | null): string | null {
  const q = queue(all)
  if (q.length) return q.find((id) => id !== current) ?? null
  const read = all.filter((t) => markOf(t) === 'read').map((t) => t.id)
  const i = current ? read.indexOf(current) : -1
  const to = read[(i + 1) % read.length]
  return to && to !== current ? to : null
}

export function headline(all: Turn[]): { count: number; text: string } {
  const count = queue(all).length
  const read = all.filter((t) => markOf(t) === 'read').length
  return { count, text: count ? `${count} new for you` : read ? `Nothing new, ${read} to answer` : 'Nothing is waiting' }
}

/** "3 new, 1 working", beside Background. A dev server is not counted as working. */
export function counts(some: Turn[]): string {
  const fresh = queue(some).length
  const working = some.filter((t) => t.agent?.st === 'work').length
  const running = some.filter((t) => !t.agent && t.running).length
  return [fresh && `${fresh} new`, working && `${working} working`, running && `${running} running`].filter(Boolean).join(', ')
}

const minutes = (ms: number): number => Math.floor(ms / 60_000)
export function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/, '')
}
export function dur(ms: number): string {
  const m = Math.max(0, minutes(ms))
  if (m < 1) return 'under a minute'
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

/** The few words after a terminal's task, in its header. */
export function brief(t: Turn, now: number): string {
  const a = t.agent
  if (!a) return t.rang !== null ? `rang at ${clock(t.rang)}` : ''
  const about = a.approx ? ', roughly' : ''
  switch (a.st) {
    case 'ready': return 'ready'
    case 'work': return a.left ? 'waiting on background work' : `${now - a.at < 60_000 ? 'just started' : dur(now - a.at)}${about}`
    case 'ask': return a.why ? a.why[0]!.toLowerCase() + a.why.slice(1) : `since ${clock(a.at)}`
    case 'back': return `at ${clock(a.at)}${about}`
    case 'read': return 'read, not answered'
    case 'done': return 'done'
  }
}

/** A whole sentence, for screen readers and pop-ups. */
export function status(t: Turn, now: number): string {
  const a = t.agent
  if (!a) return t.rang !== null ? `Rang at ${clock(t.rang)}` : t.running ? 'Running' : 'Plain shell'
  switch (a.st) {
    case 'ready': return 'Ready'
    case 'work': return a.left ? 'Waiting on background work' : `Working, ${dur(now - a.at)}`
    case 'ask': return `Needs you since ${clock(a.at)}. ${a.why ?? ''}`.trim()
    case 'back': return `Finished at ${clock(a.at)}`
    case 'read': return 'Read, not answered'
    case 'done': return 'Done'
  }
}
