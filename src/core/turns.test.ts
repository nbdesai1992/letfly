import { describe, expect, it } from 'vitest'
import type { Agent, AgentState } from './agent'
import { fitNote } from './note'
import { brief, clock, counts, dur, headline, markOf, nextUp, queue, status, type Turn } from './turns'
import { AT_END, Eyes, FULL_SCREEN, type Look } from './unread'

const agent = (st: AgentState, at = 0, more: Partial<Agent> = {}): Agent => ({ session: 's', file: '', st, at, asked: null, askedAt: null, title: null, why: null, left: 0, behind: 0, cwd: null, note: null, broke: false, old: false, approx: false, ...more })
const t = (id: string, st?: AgentState, at = 0, more: Partial<Agent> = {}): Turn => ({ id, running: st ? 'claude' : null, agent: st ? agent(st, at, more) : null, rang: null })

describe('whose turn it is', () => {
  const desk = [t('build', 'work'), t('copy', 'back', 20), t('charts', 'back', 10), t('phones', 'ask', 30), t('clean', 'read'), t('z')]
  it('those that need you come first, then the longest finished', () => {
    expect(queue(desk)).toEqual(['phones', 'charts', 'copy'])
    expect(headline(desk)).toEqual({ count: 3, text: '3 new for you' })
    expect(nextUp(desk, null)).toBe('phones')
    expect(nextUp(desk, 'phones')).toBe('charts')
  })
  it('then the ones you read and never answered, in turn', () => {
    const rest = [t('a', 'read'), t('b', 'work'), t('c', 'read')]
    expect(headline(rest).text).toBe('Nothing new, 2 to answer')
    expect(nextUp(rest, null)).toBe('a')
    expect(nextUp(rest, 'a')).toBe('c')
    expect(nextUp(rest, 'c')).toBe('a')
    expect(nextUp([t('a', 'read')], 'a')).toBeNull()
    expect(nextUp([t('a', 'back')], 'a')).toBeNull()
  })
  it('and nothing at all', () => {
    expect(headline([t('z')])).toEqual({ count: 0, text: 'Nothing is waiting' })
    expect(nextUp([t('z')], null)).toBeNull()
  })
  it('counts agents apart from programs', () => {
    const server: Turn = { id: 's', running: 'npm run dev', agent: null, rang: null }
    expect(counts([...desk, server])).toBe('3 new, 1 working, 1 running')
    expect(counts([t('z')])).toBe('')
    expect(markOf(server)).toBe('work')
    expect(markOf({ ...server, running: null, rang: 5 })).toBe('back')
    expect(markOf(t('d', 'done'))).toBe('idle')
  })
})

describe('the words beside a terminal', () => {
  const at = new Date(2026, 0, 5, 14, 5).getTime()
  const now = at + 16 * 60_000
  it('say where it stands', () => {
    expect(clock(at)).toBe('2:05')
    expect([dur(30_000), dur(5 * 60_000), dur(60 * 60_000), dur(63 * 60_000)]).toEqual(['under a minute', '5 min', '1 h', '1 h 3 min'])
    expect(brief(t('a', 'work', at), now)).toBe('16 min')
    expect(brief(t('a', 'work', now), now)).toBe('just started')
    expect(brief(t('a', 'work', at, { left: 2 }), now)).toBe('waiting on background work')
    expect(brief(t('a', 'ask', at, { why: 'Wants to run a command' }), now)).toBe('wants to run a command')
    expect(brief(t('a', 'ask', at), now)).toBe('since 2:05')
    expect(brief(t('a', 'back', at, { approx: true }), now)).toBe('at 2:05, roughly')
    expect([brief(t('a', 'read'), now), brief(t('a', 'ready'), now), brief(t('a', 'done'), now), brief(t('a'), now)]).toEqual(['read, not answered', 'ready', 'done', ''])
    expect(brief({ ...t('a'), rang: at }, now)).toBe('rang at 2:05')
  })
  it('and whole sentences', () => {
    expect(status(t('a', 'work', at), now)).toBe('Working, 16 min')
    expect(status(t('a', 'work', at, { left: 1 }), now)).toBe('Waiting on background work')
    expect(status(t('a', 'ask', at, { why: 'Asked you a question' }), now)).toBe('Needs you since 2:05. Asked you a question')
    expect(status(t('a', 'ask', at), now)).toBe('Needs you since 2:05.')
    expect([status(t('a', 'back', at), now), status(t('a', 'read'), now), status(t('a', 'ready'), now), status(t('a', 'done'), now)]).toEqual(['Finished at 2:05', 'Read, not answered', 'Ready', 'Done'])
    expect([status(t('a'), now), status({ ...t('a'), running: 'x' }, now), status({ ...t('a'), rang: at }, now)]).toEqual(['Plain shell', 'Running', 'Rang at 2:05'])
  })
})

describe('what counts as read', () => {
  const here: Look = { front: true, picked: true, atEnd: true, full: false }
  it('is 1.5 seconds at the end, with the window in front and that terminal picked', () => {
    const e = new Eyes()
    expect(e.look(here, 0)).toBe(false)
    expect(e.look(here, AT_END - 1)).toBe(false)
    expect(e.look(here, AT_END)).toBe(true)
  })
  it('starts again whenever any of that stops being true', () => {
    for (const away of [{ front: false }, { picked: false }, { atEnd: false }]) {
      const e = new Eyes()
      e.look(here, 0)
      expect(e.look({ ...here, ...away }, 1000)).toBe(false)
      expect(e.look(here, 1600)).toBe(false)
      expect(e.look(here, 1600 + AT_END)).toBe(true)
    }
    const e = new Eyes()
    e.look(here, 0)
    e.reset()
    expect(e.look(here, AT_END)).toBe(false)
  })
  it('is 3 seconds or a key in a full-screen program, wherever it is scrolled', () => {
    const full = { ...here, full: true, atEnd: false }
    const e = new Eyes()
    e.look(full, 0)
    expect(e.look(full, AT_END)).toBe(false)
    expect(e.look(full, FULL_SCREEN)).toBe(true)
    expect(e.key(full)).toBe(true)
    expect(e.key(here)).toBe(false)
    expect(e.key({ ...full, front: false })).toBe(false)
  })
})

describe('notes', () => {
  it('fit in four short bullets', () => {
    expect(fitNote({ done: ['- **Read** the page.', '2. Moved `x_y` to UTC', 'c', 'd'], next: ['Run the tests', 'Ship', 'Rest'] })).toEqual({ done: ['c', 'd'], next: ['Run the tests', 'Ship'] })
    expect(fitNote({ done: ['a'], next: ['1', '2', '3', '4'] })).toEqual({ done: ['a'], next: ['1', '2', '3'] })
    expect(fitNote({ done: ['1', '2', '3', '4', '5'], next: [] })).toEqual({ done: ['2', '3', '4', '5'], next: [] })
    expect(fitNote({ done: [], next: ['x'.repeat(60)] })!.next[0]).toHaveLength(40)
  })
  it('are nothing at all when there is nothing to say, or nonsense', () => {
    for (const raw of [null, undefined, {}, { done: 'x', next: 5 }, { done: ['', ' '], next: [{}] }]) expect(fitNote(raw)).toBeNull()
  })
})
