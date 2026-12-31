import { describe, expect, it } from 'vitest'
import { firstLine, question, readSession, SessionReader, testResult } from './session'

let n = 0
const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 12, 0, s)).toISOString()
const ms = (s: number): number => Date.parse(at(s))
const user = (text: string, s: number, more: object = {}): string => JSON.stringify({ type: 'user', timestamp: at(s), origin: { kind: 'human' }, message: { role: 'user', content: text }, ...more })
const says = (text: string, s: number, more: object = {}): string => JSON.stringify({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'text', text }] }, ...more })
const uses = (name: string, input: object, s: number, result: { bad?: boolean; out?: string } | null = {}): string[] => {
  const id = `u${++n}`
  return [
    JSON.stringify({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'tool_use', id, name, input }] } }),
    ...(result ? [JSON.stringify({ type: 'user', timestamp: at(s), message: { content: [{ type: 'tool_result', tool_use_id: id, content: result.out ?? 'ok', is_error: !!result.bad }] }, toolUseResult: {} })] : [])
  ]
}
const over = (s: number): string => JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: at(s), durationMs: 1 })

describe('a session file', () => {
  it('becomes requests, each with plain steps and an ending', () => {
    const t = readSession([
      JSON.stringify({ type: 'ai-title', aiTitle: 'Fix the timezone bug' }),
      user('Fix the timezone bug', 0),
      ...uses('Read', { file_path: '/w/app/schedule.py' }, 1),
      ...uses('Read', { file_path: '/w/app/zones.py' }, 2),
      ...uses('Read', { file_path: '/etc/hosts' }, 2, { bad: true }),
      ...uses('Edit', { file_path: '/w/app/schedule.py' }, 3),
      ...uses('Bash', { command: 'python -m pytest', description: 'Test it' }, 4, { bad: true, out: '2 failed, 12 passed in 1s' }),
      ...uses('Edit', { file_path: '/w/app/schedule.py' }, 5),
      ...uses('Bash', { command: 'pytest' }, 6, { out: '14 passed in 1s' }),
      ...uses('Bash', { command: 'git status', description: 'Check git' }, 7),
      says('## Done\n\nThe schedule now uses **UTC**.', 8),
      over(9),
      user('Thanks. Commit it', 20),
      ...uses('Bash', { command: 'git commit -m x', description: 'Commit' }, 21, { bad: true })
    ], '/w/app')
    expect(t.title).toBe('Fix the timezone bug')
    expect(t.files).toBe(3)
    expect(t.requests).toEqual([
      {
        at: ms(0), end: ms(9), ask: 'Fix the timezone bug', how: 'finished', last: 'Done',
        steps: [
          { text: 'Read 3 files, 1 did not work', files: ['schedule.py', 'zones.py', '/etc/hosts'], bad: true },
          { text: 'Changed 1 file', files: ['schedule.py'] },
          { text: 'Ran the tests, 2 failed', bad: true },
          { text: 'Changed 1 file', files: ['schedule.py'] },
          { text: 'Ran the tests, all 14 passed' },
          { text: 'Ran: Check git' }
        ]
      },
      { at: ms(20), end: null, ask: 'Thanks. Commit it', how: 'open', last: '', steps: [{ text: 'Ran: Commit, which failed', bad: true }] }
    ])
  })

  it('does not call reading a test running it, or being refused a failure', () => {
    const refused = (name: string, input: object, how: object): string[] => {
      const [call, result] = uses(name, input, 1, { bad: true, out: 'x' })
      return [call!, JSON.stringify({ ...JSON.parse(result!), ...how })]
    }
    const no = { permissionDecision: { decision: 'reject' } }
    const t = readSession([
      user('go', 0),
      ...uses('Bash', { command: 'cat test_clock.py', description: 'Show the test' }, 1),
      ...uses('Bash', { command: 'python3 -u tests/test_clock.py' }, 1, { bad: true, out: 'FAILED (failures=2)' }),
      ...refused('Bash', { command: 'pytest; echo $?' }, no),
      ...refused('Bash', { command: 'rm x' }, no),
      ...refused('Edit', { file_path: '/w/a' }, no),
      ...uses('Write', { file_path: '/w/b' }, 1, { bad: true, out: "The user doesn't want to proceed with this tool use." })
    ])
    expect(t.requests[0]!.steps.map((s) => s.text)).toEqual(['Ran: Show the test', 'Ran the tests, 2 failed', 'Was not allowed to run the tests', 'Was not allowed to run a command', 'Was not allowed to change a file', 'Was not allowed to write a file'])
  })

  it('says when you stopped it and when it failed', () => {
    const t = readSession([user('a', 0), user('[Request interrupted by user]', 5, { origin: undefined }), user('b', 10), says('API Error: limit', 12, { isApiErrorMessage: true }), user('c', 20), says('Fine', 21)])
    expect(t.requests.map((r) => [r.ask, r.how, r.end])).toEqual([['a', 'stopped', ms(5)], ['b', 'failed', ms(12)], ['c', 'open', null]])
    expect(t.requests[1]!.last).toBe('API Error: limit')
  })

  it('keeps work that Claude woke up for inside the same request', () => {
    const t = readSession([user('run it', 0), says('Started', 1), over(2), user('<task-notification>x</task-notification>', 60, { origin: { kind: 'task-notification' } }), says('All good', 61), over(62)])
    expect(t.requests).toHaveLength(1)
    expect(t.requests[0]).toMatchObject({ end: ms(62), how: 'finished', last: 'All good', steps: [{ text: 'Background work finished' }] })
  })

  it('reads older files, which do not say who was typing', () => {
    const old = (text: string, more: object = {}): string => user(text, 0, { origin: undefined, ...more })
    const t = readSession([old('<command-name>/clear</command-name>'), old('hidden', { isMeta: true }), old('Real words'), old('<local-command-stdout>x</local-command-stdout>'), old('<pasted_content id="1">log</pasted_content id="1">')])
    expect(t.requests.map((r) => r.ask)).toEqual(['Real words', 'log'])
  })

  it('does not mistake Claude’s summary of an earlier conversation for your words', () => {
    const summary = 'This session is being continued from a previous conversation that ran out of context.'
    expect(readSession([user('hello', 0), user(summary, 5, { origin: undefined })]).requests).toHaveLength(1)
    expect(readSession([user('hello', 0, { origin: undefined }), user(summary, 5, { origin: undefined }), user('x', 6, { origin: undefined, isCompactSummary: true })]).requests).toHaveLength(1)
  })

  it('survives damage, other people’s fields, and helpers', () => {
    const t = readSession(['{"type":"user","mess', '', 'null', '[1,2]', '5', JSON.stringify({ type: 'brand-new', x: 1 }), JSON.stringify({ type: 'assistant' }), JSON.stringify({ type: 'user', message: 'odd' }), user('hello', 0), JSON.stringify({ type: 'assistant', message: { content: 'text' } }), JSON.stringify({ type: 'assistant', message: { content: [null, { type: 'tool_use' }] } }), says('from a helper', 3, { isSidechain: true }), JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'nobody' }] } })])
    expect(t.requests).toHaveLength(1)
    expect(t.skipped).toBe(1)
    expect(t.requests[0]!.last).toBe('')
    expect(readSession([]).requests).toEqual([])
  })

  it('groups what is repetitive and names what is not', () => {
    const t = readSession([
      user('go', 0),
      ...[1, 2, 3, 4].flatMap((i) => uses('Bash', { command: `echo ${i}` }, i, { bad: i === 2 })),
      ...uses('Grep', { pattern: 'x' }, 5), ...uses('Glob', {}, 5), ...uses('WebSearch', { query: 'time zones' }, 6), ...uses('WebFetch', { url: 'https://docs.python.org/3/' }, 7),
      ...uses('Agent', { description: 'Look around' }, 8), ...uses('AskUserQuestion', {}, 9), ...uses('ExitPlanMode', {}, 9), ...uses('mcp__todoist__add', {}, 10), ...uses('SecretNewTool', {}, 11),
      ...uses('Write', { file_path: '/a' }, 12), ...uses('Write', { file_path: '/b' }, 12), ...uses('Bash', { command: 'npm test' }, 13, { bad: true, out: 'crash' }), ...uses('Bash', { command: 'npm test' }, 14, { out: 'fine' })
    ])
    expect(t.requests[0]!.steps.map((s) => s.text)).toEqual(['Ran 4 commands, 1 failed', 'Searched the files (2 times)', 'Searched the web for “time zones”', 'Read docs.python.org', 'Started a helper: Look around', 'Asked you a question', 'Showed you a plan', 'Used todoist', 'Wrote 2 files', 'Ran the tests 2 times'])
  })

  it('knows the recap and what is left on the list', () => {
    const t = readSession([user('go', 0), ...uses('TodoWrite', { todos: [{ content: 'old', status: 'pending' }] }, 1), ...uses('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }] }, 2), JSON.stringify({ type: 'system', subtype: 'away_summary', content: 'We fixed it.' }), JSON.stringify({ type: 'custom-title', customTitle: 'Mine' })])
    expect(t).toMatchObject({ recap: 'We fixed it.', todo: ['b'], title: 'Mine' })
    const u = readSession([user('go', 0), ...uses('TaskCreate', { subject: 'one' }, 1, { out: 'Task #4 created successfully: one' }), ...uses('TaskCreate', { subject: 'two' }, 1, { out: 'Task #5 created successfully: two' }), ...uses('TaskUpdate', { taskId: '4', status: 'completed' }, 2), ...uses('TaskUpdate', { taskId: '9', status: 'completed' }, 2)])
    expect(u.todo).toEqual(['two'])
  })
})

describe('small readings', () => {
  it('of test output', () => {
    expect([testResult('Tests  2 failed | 5 passed'), testResult('7 passing (2s)'), testResult('1 passed'), testResult('nothing'), testResult('Ran 3 tests in 0.001s\n\nOK'), testResult('Ran 1 test in 0.001s\n\nOK'), testResult('Ran 3 tests in 0.1s\n\nFAILED (failures=2)')]).toEqual(['2 failed', 'all 7 passed', '1 passed', null, 'all 3 passed', '1 passed', '2 failed'])
  })
  it('of a first line', () => {
    expect(firstLine('---\n\n1. See [the page](http://x) for `to_minutes`')).toBe('See the page for to_minutes')
    expect(firstLine('***')).toBe('')
    expect(firstLine('Small teams were charged\nless than nothing.\n\nMore.')).toBe('Small teams were charged less than nothing.')
    expect(firstLine('# Done\nAll of it')).toBe('Done')
    expect(firstLine('- one\n- two')).toBe('one')
    expect(firstLine('Look:\n```\nx\n```')).toBe('Look:')
  })
})

describe('a note without AI', () => {
  const read = (lines: string[]): SessionReader => {
    const r = new SessionReader('/w')
    lines.forEach((l) => r.feed(l))
    return r
  }
  const work = [user('Fix the clock in the importer', 0), ...uses('Read', { file_path: '/w/a' }, 1), ...uses('Edit', { file_path: '/w/b_1.py' }, 2), ...uses('Bash', { command: 'pytest' }, 3, { out: '3 passed' }), says('It adds the minutes now.', 4), over(5)]
  it('says what changed and how the tests went', () => {
    expect(read(work).note('back', null)).toEqual({ done: ['Changed b_1.py', 'Tests: all 3 passed'], next: ['You look it over'] })
    expect(read([user('x', 0), ...uses('Write', { file_path: '/a.md' }, 1), ...uses('Edit', { file_path: '/a.md' }, 1), ...uses('Edit', { file_path: '/b.py' }, 1), ...uses('Edit', { file_path: '/c.py' }, 1)]).note('back', null).done).toEqual(['Wrote a.md', 'Changed b.py and c.py'])
    expect(read([user('x', 0), ...['a', 'b', 'c'].flatMap((f) => uses('Edit', { file_path: `/${f}` }, 1)), ...uses('Bash', { command: 'npm test' }, 2, { bad: true, out: 'crash' })]).note('back', null).done).toEqual(['Changed 3 files', 'Ran the tests, and they failed'])
  })
  it('falls back to what it read, looked up, ran or answered', () => {
    expect(read([user('x', 0), ...uses('Read', { file_path: '/a' }, 1), ...uses('WebSearch', { query: 'q' }, 1), ...uses('Bash', { command: 'ls' }, 1)]).note('back', null).done).toEqual(['Read a', 'Looked on the web'])
    expect(read([user('x', 0), ...uses('Bash', { command: 'ls' }, 1)]).note('back', null).done).toEqual(['1 command run'])
    expect(read([user('Tuesday or Friday?', 0), says('Tuesday.', 1)]).note('back', null).done).toEqual(['Answered: Tuesday or Friday?'])
    expect(read([user('x', 0), ...uses('Bash', { command: 'npm test' }, 1, { out: 'odd' })]).note('back', null).done).toEqual(['Ran the tests'])
    expect(read([]).note('back', null)).toEqual({ done: [], next: [] })
  })
  it('while working, says what it is on, and what it has done so far', () => {
    expect(read([...work, user('Now the docs', 10)]).note('work', null)).toEqual({ done: ['Fix the clock in the importer'], next: ['Now the docs'] })
    expect(read([...work, user('Now the docs', 10), ...uses('Write', { file_path: '/w/d.md' }, 11), ...uses('TodoWrite', { todos: [{ content: 'Check the links', status: 'pending' }] }, 12)]).note('work', null)).toEqual({ done: ['Wrote d.md'], next: ['Now the docs', 'Check the links'] })
  })
  it('puts first what it needs from you', () => {
    expect(read(work).note('ask', 'Wants to run a command').next).toEqual(['Wants to run a command'])
    expect(read(work).note('ask', null).next).toEqual(['Needs your OK'])
    // It has not answered anything yet.
    expect(read([user('Tuesday or Friday?', 0)]).note('ask', 'Asked you a question').done).toEqual([])
    expect(read(work).note('back', null, 'Done.\n\nShould I also fix the docs?').next).toEqual(['Should I also fix the docs?'])
    expect(read([...work, ...uses('TodoWrite', { todos: [{ content: 'Ship it', status: 'pending' }] }, 5)]).note('back', null).next).toEqual(['Ship it'])
    expect(read([user('x', 0), user('[Request interrupted by user]', 1, { origin: undefined })]).note('read', null).next).toEqual(['You stopped it. Tell it what to do'])
  })
})

describe('the question Claude ends with', () => {
  it('is found at the end, when it is asked of you', () => {
    expect(question('All done.\n\nDo you want me to change it to `+`?')).toBe('Do you want me to change it to +?')
    expect(question('Two options: A and B. Which do you prefer?\n\nBoth are safe.')).toBe('Which do you prefer?')
    expect(question('and should I ship it?')).toBe('Should I ship it?')
  })
  it('is found quickly, however long the reply', () => {
    const bullets = Array.from({ length: 400 }, (_, i) => `- point ${i} about the thing with no full stop at the end of the line`).join('\n')
    const t0 = performance.now()
    expect(question(bullets)).toBeNull()
    expect(question(`${bullets}\nDo you want all of these?`)).toContain('want all of these?')
    expect(performance.now() - t0).toBeLessThan(50)
  })
  it('is not a line from something it wrote, or one asked earlier', () => {
    expect(question('I wrote faq.md:\n\n- What is it?\n- How much does it cost?')).toBeNull()
    expect(question('Do you want tea?\n\nNo.\n\nFine.\n\nDone.')).toBeNull()
    expect(question('')).toBeNull()
  })
})
