import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isClaudeTitle, isServer, plainPrompt, Sessions, Tracker, wants, type ClaudeEvent, type News } from './agent'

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
      expect(t.typed('\x1b[A', 900)).toBe(false)
      expect(t.typed(key, 901)).toBe(true)
      expect(t.agent!.st).toBe('work')
    }
  })
  it('two permissions: needs you until both are answered, timed from the first', () => {
    const t = busy()
    t.event(ev('PermissionRequest', bash('a')), 20)
    expect(t.event(ev('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: 'x' } }), 21)).toBeNull()
    t.typed('1', 500)
    expect(t.agent).toMatchObject({ st: 'ask', at: 20, why: 'Wants to change a file' })
    t.event(ev('PermissionDenied', { tool_name: 'Write', tool_input: { file_path: 'x' } }), 600)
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
    // Cut off in the middle of something, which is news.
    expect(u.gone(30)).toBe('back')
    expect(u.agent).toBeNull()
    expect(u.rang).toBe(30)
    expect(u.gone(31)).toBeNull()
    const done = busy()
    done.event(ev('Stop'), 20)
    expect(done.gone(30)).toBeNull()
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

describe('what an independent review found', () => {
  it('a goal keeps Claude going after it stops, and the real end still shows', () => {
    const t = busy()
    t.event(ev('Stop', { stop_hook_active: false }), 1000)
    t.seen(3000)
    // A result that was only late changes nothing.
    t.event(ev('PostToolUse', bash('a')), 3500)
    expect(t.agent!.st).toBe('read')
    t.event(ev('PostToolUse', bash('b')), 9000)
    expect(t.agent!.st).toBe('work')
    expect(t.event(ev('Stop', { stop_hook_active: true }), 20_000)).toBe('back')
    // Even with no tools in between.
    t.seen(21_000)
    expect(t.event(ev('Stop', { stop_hook_active: true }), 30_000)).toBe('back')
  })
  it('after you stop it, late results do not start it again', () => {
    const t = busy()
    t.event(ev('Interrupt', { source: 'user' }), 1000)
    t.event(ev('PostToolUse', bash('a')), 9000)
    expect(t.agent!.st).toBe('read')
  })
  it('a prompt announced only by a notice needs you, unless you just answered it', () => {
    const t = busy()
    const notice = ev('Notification', { notification_type: 'permission_prompt' })
    expect(t.event(notice, 1000)).toBe('ask')
    expect(t.agent!.why).toBe('Needs your OK')
    t.event(ev('PostToolUse', bash('anything')), 2000)
    expect(t.agent!.st).toBe('work')
    expect(t.event(notice, 2500)).toBeNull()
    expect(t.event(notice, 9000)).toBe('ask')
    expect(t.event(ev('Notification', { notification_type: 'idle_prompt' }), 9001)).toBeNull()
  })
  it('a key typed as the prompt appears is not an answer', () => {
    const t = busy()
    t.event(ev('PermissionRequest', bash('ls')), 1000)
    expect(t.typed('y', 1100)).toBe(false)
    expect(t.agent!.st).toBe('ask')
    expect(t.typed('y', 1500)).toBe(true)
  })
  it('a helper’s question outlives the end of the main turn, and your next request', () => {
    const t = busy()
    t.event(ev('PermissionRequest', { ...bash('ls'), agent_id: 'h1' }), 1000)
    expect(t.event(ev('Stop', { background_tasks: [{ type: 'subagent' }] }), 2000)).toBeNull()
    expect(t.agent).toMatchObject({ st: 'ask', why: 'Wants to run a command' })
    t.typed('\x1b[A', 2500)
    t.event(ask('meanwhile'), 3000)
    expect(t.agent!.st).toBe('ask')
    t.event(ev('PostToolUse', { ...bash('ls'), agent_id: 'h1' }), 4000)
    expect(t.agent!.st).toBe('work')
    // A helper that is gone cannot be waiting for you.
    t.event(ev('PermissionRequest', { ...bash('rm'), agent_id: 'h2' }), 5000)
    expect(t.event(ev('Stop', { background_tasks: [] }), 6000)).toBe('back')
  })
  it('sending a plan back with words answers it', () => {
    const t = busy()
    t.event(ev('PreToolUse', { tool_name: 'ExitPlanMode' }), 1000)
    expect(t.typed('\r', 5000)).toBe(true)
    expect(t.agent!.st).toBe('work')
    expect(t.event(ev('PreToolUse', { tool_name: 'ExitPlanMode' }), 9000)).toBe('ask')
  })
  it('something left running that never ends does not hide the finish forever', () => {
    const t = busy()
    t.event(ev('Stop', { background_tasks: [{ type: 'shell', command: 'python app.py' }] }), 1000)
    expect(t.tick(60_000, true)).toBeNull()
    expect(t.tick(1000 + 10 * 60_000 + 1, true)).toBe('back')
    expect(t.agent!.why).toBe('1 still running in the background')
  })
  it('an idle window title ends work that no event ended', () => {
    const t = busy()
    expect([t.tick(1000, false), t.tick(2000, true), t.tick(7000, true)]).toEqual([null, null, null])
    expect(t.tick(8100, true)).toBe('back')
    expect(t.tick(9000, true)).toBeNull()
    const u = busy()
    u.tick(1000, true)
    u.tick(3000, false)
    expect(u.tick(8000, true)).toBeNull()
  })
  it('an error can be marked done, and a question cannot', () => {
    const t = busy()
    t.event(ev('StopFailure', { error: 'rate_limit' }), 1000)
    expect(t.agent!.broke).toBe(true)
    expect(t.done(2000)).toBe(true)
    expect(t.agent).toMatchObject({ st: 'done', broke: false })
  })
})

describe('several sessions in one terminal', () => {
  const on = (id: string, name: string, more: ClaudeEvent = {}): ClaudeEvent => ({ session_id: id, transcript_path: `/${id}`, hook_event_name: name, ...more })
  it('show the one that wants you most', () => {
    const s = new Sessions()
    s.event(on('a', 'SessionStart', { source: 'startup' }), 1)
    s.typed('\r', 2)
    s.event(on('a', 'UserPromptSubmit', { prompt: 'first' }), 3)
    s.event(on('b', 'SessionStart', { source: 'startup' }), 4)
    s.event(on('b', 'UserPromptSubmit', { prompt: 'second' }), 5)
    expect(s.event(on('a', 'PermissionRequest', bash('ls')), 6)).toBe('ask')
    expect(s.agent).toMatchObject({ session: 'a', st: 'ask', asked: 'first' })
    expect(s.event(on('b', 'Stop'), 7)).toBe('back')
    expect(s.agent!.session).toBe('a')
    expect(s.typed('1', 900)).toBe(true)
    expect(s.agent!.session).toBe('b')
    expect(s.seen(901)).toBe(true)
    expect(s.agent).toMatchObject({ session: 'a', st: 'work' })
    s.event(on('a', 'SessionEnd', { reason: 'other' }), 1000)
    expect(s.agent!.session).toBe('b')
    expect([s.unread(1001), s.done(1002)]).toEqual([true, true])
  })
  it('clear and resume put one in place of another, and late events do not bring it back', () => {
    const s = new Sessions()
    s.event(on('a', 'SessionStart', { source: 'startup' }), 1)
    s.event(on('a', 'SessionEnd', { reason: 'clear' }), 2)
    expect(s.agent!.session).toBe('a')
    s.event(on('b', 'SessionStart', { source: 'clear' }), 3)
    expect(s.agent).toMatchObject({ session: 'b', st: 'ready' })
    expect(s.event(on('a', 'Stop'), 4)).toBeNull()
    expect(s.agent!.session).toBe('b')
    s.event(on('b', 'SessionEnd', { reason: 'resume' }), 5)
    s.event(on('a', 'SessionStart', { source: 'resume' }), 6)
    expect(s.agent).toMatchObject({ session: 'a', old: true })
  })
  it('know a request typed before their first event', () => {
    const s = new Sessions()
    s.typed('claude hello\r', 1)
    s.event(on('a', 'UserPromptSubmit', { prompt: 'hello' }), 2)
    expect(s.agent!.asked).toBe('hello')
    s.tell({ title: 'Hi' })
    expect(s.agent!.title).toBe('Hi')
  })
  it('all end when the shell comes back, and say so if one was cut off', () => {
    const s = new Sessions()
    s.event(on('a', 'SessionStart', { source: 'startup' }), 1)
    s.event(on('a', 'UserPromptSubmit', { prompt: 'x' }), 2)
    expect(s.gone(10)).toBe('back')
    expect(s.agent).toBeNull()
    expect(s.rang).toBe(10)
    expect(s.seen(11)).toBe(true)
    expect(s.gone(12)).toBeNull()
  })
  it('plain programs and guesses still work, and give way to real events', () => {
    const s = new Sessions()
    expect(s.bell(1)).toBe('back')
    s.guess('◐ Story', 2)
    expect(s.agent).toMatchObject({ approx: true, st: 'work' })
    s.event(on('a', 'SessionStart', { source: 'startup' }), 3)
    expect(s.agent).toMatchObject({ approx: false, st: 'ready' })
    expect([s.bell(4), s.guess('✳ Story', 5)]).toEqual([null, null])
    s.event(on('a', 'UserPromptSubmit', { prompt: 'x' }), 6)
    s.tick(10, true)
    expect(s.tick(7000, true)).toBe('back')
  })
})

describe('what goes along when it is started again', () => {
  it('knows its folder, and everything it left running, servers included', () => {
    const t = new Tracker()
    t.event({ hook_event_name: 'SessionStart', session_id: 's', cwd: '/w/proj' }, 0)
    expect(t.agent).toMatchObject({ cwd: '/w/proj', behind: 0 })
    t.event({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'go' }, 1000)
    t.event({ hook_event_name: 'Stop', session_id: 's', background_tasks: [{ type: 'shell', command: 'npm run dev' }] }, 2000)
    // Finished, as far as you are concerned. But closing it stops the server.
    expect(t.agent).toMatchObject({ st: 'back', left: 0, behind: 1 })
    t.event({ hook_event_name: 'Stop', session_id: 's', background_tasks: [{ type: 'shell', command: 'npm test' }] }, 3000)
    t.tick(3000 + 11 * 60_000, false)
    expect(t.agent).toMatchObject({ st: 'back', behind: 1 })
    t.event({ hook_event_name: 'Stop', session_id: 's', background_tasks: [] }, 4000)
    expect(t.agent!.behind).toBe(0)
  })
})
