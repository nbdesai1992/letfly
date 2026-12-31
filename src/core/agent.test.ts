import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isClaudeTitle, isServer, plainPrompt, Tracker, wants, type ClaudeEvent, type News } from './agent'

const S = { session_id: 's1', transcript_path: '/t.jsonl' }
const ev = (hook_event_name: string, more: ClaudeEvent = {}): ClaudeEvent => ({ ...S, hook_event_name, ...more })
const start = ev('SessionStart', { source: 'startup' })
const ask = (prompt = 'Fix it'): ClaudeEvent => ev('UserPromptSubmit', { prompt })
const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } })

/** A session where the person has asked for something, at time 10. */
function busy(): Tracker {
  const t = new Tracker()
  t.event(start, 1)
  t.typed('\r', 9)
  t.event(ask(), 10)
  return t
}

describe('every row of the state table', () => {
  it('asked: working, with what you asked and when', () => {
    const t = busy()
    expect(t.agent).toMatchObject({ st: 'work', at: 10, asked: 'Fix it', askedAt: 10, title: 'Fix it' })
  })
  it('asked by Claude itself: working, but not your words', () => {
    const t = busy()
    t.event(ev('Stop', { background_tasks: [] }), 20)
    t.event(ask('<task-notification> done'), 30)
    expect(t.agent).toMatchObject({ st: 'work', at: 30, asked: 'Fix it', askedAt: 10 })
    t.event(ev('Stop'), 40)
    // A timer goes off with the words you gave it earlier. You typed nothing since.
    t.event(ask('check the build'), 50)
    expect(t.agent).toMatchObject({ asked: 'Fix it', askedAt: 10 })
    t.typed('and now this\r', 60)
    t.event(ask('and now this'), 61)
    expect(t.agent).toMatchObject({ asked: 'and now this', title: 'Fix it' })
  })
  it('a permission: needs you, then working after that tool’s result', () => {
    const t = busy()
    expect(t.event(ev('PermissionRequest', bash('ls')), 20)).toBe('ask')
    expect(t.agent).toMatchObject({ st: 'ask', at: 20, why: 'Wants to run a command' })
    // Something else that was running beside it finishes first.
    t.event(ev('PostToolUse', bash('pwd')), 25)
    expect(t.agent!.st).toBe('ask')
    t.event(ev('PostToolUse', bash('ls')), 30)
    expect(t.agent).toMatchObject({ st: 'work', why: null })
  })
  it('a permission answered with a key: working at once', () => {
    for (const key of ['\r', '1', 'y']) {
      const t = busy()
      t.event(ev('PermissionRequest', bash('sleep 60')), 20)
      expect(t.typed('\x1b[A', 21)).toBe(false)
      expect(t.typed(key, 22)).toBe(true)
      expect(t.agent!.st).toBe('work')
    }
  })
  it('two permissions: needs you until both are answered, timed from the first', () => {
    const t = busy()
    t.event(ev('PermissionRequest', bash('a')), 20)
    expect(t.event(ev('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'x' } }), 21)).toBeNull()
    t.typed('1', 25)
    expect(t.agent).toMatchObject({ st: 'ask', at: 20, why: 'Wants to change a file' })
    t.event(ev('PermissionDenied', { tool_name: 'Write', tool_input: { file_path: 'x' } }), 30)
    expect(t.agent!.st).toBe('work')
  })
  it('a question or a plan: needs you once, until its own result', () => {
    const t = busy()
    const q = { tool_name: 'AskUserQuestion', tool_input: { questions: [1] } }
    expect(t.event(ev('PreToolUse', q), 20)).toBe('ask')
    expect(t.event(ev('PermissionRequest', q), 21)).toBeNull()
    expect(t.typed('2', 22)).toBe(false)
    t.event(ev('PostToolUse', { ...q, tool_input: { questions: [1], answers: {} } }), 30)
    expect(t.agent!.st).toBe('work')
    expect(t.event(ev('PreToolUse', { tool_name: 'ExitPlanMode' }), 40)).toBe('ask')
    expect(t.agent!.why).toBe('Has a plan for you to approve')
    expect(t.event(ev('PreToolUse', bash('ls')), 41)).toBeNull()
  })
  it('a form from a tool: needs you, until it is filled in', () => {
    const t = busy()
    expect(t.event(ev('Notification', { notification_type: 'permission_prompt' }), 19)).toBeNull()
    expect(t.event(ev('Notification', { notification_type: 'elicitation_dialog' }), 20)).toBe('ask')
    t.event(ev('ElicitationResult'), 30)
    expect(t.agent!.st).toBe('work')
  })
  it('finished: unread', () => {
    const t = busy()
    expect(t.event(ev('Stop', { background_tasks: [], session_crons: [] }), 50)).toBe('back')
    expect(t.agent).toMatchObject({ st: 'back', at: 50 })
  })
  it('finished with work left behind: still working', () => {
    const t = busy()
    expect(t.event(ev('Stop', { background_tasks: [{ type: 'shell', command: 'python train.py' }, { type: 'subagent' }] }), 50)).toBeNull()
    expect(t.agent).toMatchObject({ st: 'work', left: 2, why: 'Waiting on background work' })
    expect(t.event(ev('Stop', { background_tasks: [], session_crons: [{ recurring: false }] }), 60)).toBeNull()
    expect(t.event(ev('Stop', { background_tasks: [], session_crons: [{ recurring: true }] }), 70)).toBe('back')
  })
  it('finished with only a dev server left: finished', () => {
    const t = busy()
    expect(t.event(ev('Stop', { background_tasks: [{ type: 'shell', command: 'npm run dev' }] }), 50)).toBe('back')
  })
  it('an error: needs you, with the reason', () => {
    const t = busy()
    expect(t.event(ev('StopFailure', { error: 'rate_limit' }), 50)).toBe('ask')
    expect(t.agent!.why).toBe('Reached a usage limit')
    // Pressing Return does not fix it. Asking again does.
    expect(t.typed('\r', 51)).toBe(false)
    expect(t.agent!.st).toBe('ask')
    t.event(ask('again'), 52)
    expect(t.agent!.st).toBe('work')
    t.event(ev('StopFailure', { error: 'something_new' }), 60)
    expect(t.agent!.why).toBe('Stopped with an error')
  })
  it('stopped by you: read, not news. Stopped by something else: news', () => {
    const t = busy()
    expect(t.event(ev('Interrupt', { source: 'user', reason: 'stop' }), 20)).toBeNull()
    expect(t.agent!.st).toBe('read')
    expect(t.event(ev('Stop'), 21)).toBeNull()
    expect(t.agent!.st).toBe('read')
    const u = busy()
    expect(u.event(ev('Interrupt', { source: 'system' }), 20)).toBe('back')
  })
  it('a new session: ready. Compacting: nothing changes', () => {
    const t = busy()
    t.event(ev('SessionStart', { source: 'compact', session_id: 's1' }), 20)
    expect(t.agent).toMatchObject({ st: 'work', at: 10 })
    t.event(ev('SessionEnd', { reason: 'clear' }), 30)
    t.event({ ...start, source: 'clear', session_id: 's2' }, 31)
    expect(t.agent).toMatchObject({ st: 'ready', session: 's2', asked: null })
  })
  it('the session ending, or the shell coming back: a plain shell', () => {
    const t = busy()
    t.event(ev('SessionEnd', { reason: 'prompt_input_exit' }), 20)
    expect(t.agent).toBeNull()
    const u = busy()
    expect(u.gone()).toBe(true)
    expect(u.agent).toBeNull()
    expect(u.gone()).toBe(false)
  })
})

describe('events that arrive late or out of nowhere', () => {
  it('a tool’s result after it finished changes nothing', () => {
    const t = busy()
    t.event(ev('Stop'), 20)
    t.event(ev('PostToolUse', bash('ls')), 21)
    expect(t.agent!.st).toBe('back')
  })
  it('from the session before are ignored', () => {
    const t = busy()
    t.event({ ...start, session_id: 's2', source: 'clear' }, 20)
    t.event(ev('Stop'), 21)
    expect(t.agent).toMatchObject({ st: 'ready', session: 's2' })
    t.event(ev('SessionEnd', { reason: 'other' }), 22)
    expect(t.agent).not.toBeNull()
  })
  it('without a start are still understood', () => {
    const t = new Tracker()
    expect(t.event(ev('PostToolUse', bash('ls')), 1)).toBeNull()
    expect(t.agent).toBeNull()
    expect(t.event(ev('Stop'), 2)).toBe('back')
    expect(t.event(ev('SomethingNew'), 3)).toBeNull()
    expect(t.event({}, 4)).toBeNull()
  })
})

describe('reading and marking', () => {
  it('goes from finished to read, back to unread at its own time, and to done', () => {
    const t = busy()
    t.event(ev('Stop'), 50)
    expect(t.seen(60)).toBe(true)
    expect(t.agent!.st).toBe('read')
    expect(t.seen(61)).toBe(false)
    expect(t.unread(70)).toBe(true)
    expect(t.agent!.st).toBe('back')
    expect(t.done(80)).toBe(true)
    expect(t.agent!.st).toBe('done')
    expect(t.done(81)).toBe(false)
    expect(t.unread(82)).toBe(true)
  })
  it('does nothing while it works or needs you', () => {
    const t = busy()
    expect([t.seen(11), t.unread(11), t.done(11)]).toEqual([false, false, false])
    t.event(ev('PermissionRequest', bash('ls')), 20)
    expect([t.seen(21), t.unread(21), t.done(21)]).toEqual([false, false, false])
  })
})

describe('programs that are not Claude, and Claude without events', () => {
  it('a bell means finished, until you look', () => {
    const t = new Tracker()
    expect(t.bell(5)).toBe('back')
    expect(t.rang).toBe(5)
    expect(t.seen(6)).toBe(true)
    expect(t.rang).toBeNull()
    expect(busy().bell(20)).toBeNull()
  })
  it('guesses from the window title', () => {
    const t = new Tracker()
    expect(t.guess('✳ Claude Code', 1)).toBeNull()
    expect(t.agent).toMatchObject({ approx: true, st: 'ready' })
    // As Claude Code 2.1.358 really does it.
    t.guess('◐ Claude Code', 2)
    expect(t.agent).toMatchObject({ st: 'work', title: null })
    t.guess('◑ Lighthouse story', 3)
    expect(t.agent).toMatchObject({ st: 'work', at: 2, title: 'Lighthouse story' })
    expect(t.guess('vim notes', 4)).toBeNull()
    expect(t.agent!.st).toBe('work')
    expect(t.guess('✳ Fixing it', 9)).toBe('back')
    t.guess('⠐ More', 10)
    expect(t.bell(11)).toBe('back')
    expect(t.bell(12)).toBeNull()
    // Real events end the guessing.
    t.event(ask(), 20)
    expect(t.agent).toMatchObject({ approx: false, st: 'work' })
    expect(t.guess('✳', 21)).toBeNull()
    expect(t.agent!.st).toBe('work')
  })
  it('knows Claude’s window title from any other', () => {
    expect(['✳ Claude Code', '⠐ Fix it', '◓ x'].every(isClaudeTitle)).toBe(true)
    expect(['vim', '~/code', '', '◐'].some(isClaudeTitle)).toBe(false)
  })
  it('takes a better title and a note', () => {
    const t = busy()
    t.tell({ title: 'Fix the timezone', note: { done: [], next: ['x'] } })
    expect(t.agent).toMatchObject({ title: 'Fix the timezone', note: { done: [], next: ['x'] } })
    const none = new Tracker()
    none.tell({ title: 'x' })
    expect(none.agent).toBeNull()
  })
})

describe('words', () => {
  it('know a server from a job', () => {
    for (const c of ['npm run dev', 'vite', 'python3 -m http.server 8000', 'next start', 'tail -f x.log', 'docker compose up', 'npx tsc --watch', 'flask --app x run', 'rails s']) expect(isServer(c), c).toBe(true)
    for (const c of ['npm test', 'python train.py', 'cargo build', 'sleep 60', 'npm run build', 'pytest -x']) expect(isServer(c), c).toBe(false)
  })
  it('say what a tool wants', () => {
    expect(wants('Read')).toBe('Wants to read a file')
    expect(wants('WebSearch')).toBe('Wants to use the web')
    expect(wants('mcp__todoist__add')).toBe('Wants to use todoist')
    expect(wants('Mystery')).toBe('Needs your OK')
  })
  it('strip the wrapping around a prompt', () => {
    expect(plainPrompt('Look <pasted_content id="1">\nabc\n</pasted_content id="1"><system-reminder>no</system-reminder>')).toBe('Look \nabc')
  })
})

describe('events recorded from real Claude Code', () => {
  const recorded = JSON.parse(readFileSync(join(import.meta.dirname, '../../tests/fixtures/claude-events.json'), 'utf8')) as Record<string, ClaudeEvent[]>
  const play = (name: string): { t: Tracker; states: string[]; news: News[] } => {
    const t = new Tracker()
    t.event({ ...start, session_id: '<session_id>' }, 0)
    t.typed('\r', 1)
    const states: string[] = []
    const news: News[] = []
    recorded[name]!.forEach((e, i) => {
      news.push(t.event(e, 10 + i))
      states.push(t.agent?.st ?? 'shell')
    })
    return { t, states, news }
  }
  it('give the right state after each one', () => {
    expect(play('asked-and-finished').states).toEqual(['work', 'back'])
    expect(play('permission-refused').states).toEqual(['work', 'ask', 'ask', 'read'])
    expect(play('allowed-tool').states).toEqual(['work', 'work', 'back'])
    expect(play('question').states).toEqual(['work', 'ask', 'ask', 'work', 'back'])
    expect(play('interrupted').states).toEqual(['work', 'read'])
    expect(play('background').states).toEqual(['work', 'work', 'work', 'work', 'back'])
    expect(play('background').news.filter(Boolean)).toEqual(['back'])
    expect(play('cleared').states.at(-1)).toBe('ready')
    expect(play('resumed').states).toEqual(['ready'])
  })
})
