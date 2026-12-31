import { plainPrompt, type AgentState } from './agent'
import { cut } from './names'

/**
 * Reads Claude Code's own record of a session, one JSON object per line. The
 * format is not documented and does change, so anything unknown is skipped and
 * counted, and nothing here can throw.
 */
export interface Step {
  text: string
  /** Files it touched, relative to the terminal's folder when they are inside it. */
  files?: string[]
  bad?: boolean
}

export interface Request {
  at: number
  /** Null while it is still going. */
  end: number | null
  ask: string
  steps: Step[]
  how: 'finished' | 'stopped' | 'failed' | 'open'
  /** The first line of Claude's closing answer. */
  last: string
}

export interface Trace {
  requests: Request[]
  /** How many different files were touched. */
  files: number
  /** Lines that could not be read at all. */
  skipped: number
  /** Claude Code's own name for the session, when it has one. */
  title: string | null
  /** Its own recap, when there is one. */
  recap: string | null
  /** Open items from its task list. */
  todo: string[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
const time = (v: unknown): number => Date.parse(str(v)) || 0

interface Act {
  kind: 'read' | 'edit' | 'write' | 'run' | 'test' | 'web' | 'other'
  text: string
  file?: string
  bad?: boolean
  detail?: string
}

/** Running tests, and not just reading or listing them. */
const TESTS = /\b(python[\d.]*|node|ruby|bun|deno|sh|bash)\s+(-\S+\s+)*\S*(\btest_\w+|\w+[._]test|\w+\.spec)\.\w+|\b(pytest|vitest|jest|mocha|rspec|phpunit|tox|unittest)\b|\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|t)\b|\b(cargo|go|swift|deno|mix|dotnet|gradle|mvn|make|rake|playwright)\s+test\b/

/** "all 14 passed" or "2 failed", from what the test program printed. */
export function testResult(out: string): string | null {
  const failed = Number(/(\d+)\s+(?:tests?\s+)?fail(?:ed|ures?|ing)?\b/i.exec(out)?.[1] ?? 0)
  const passed = Number(/(\d+)\s+(?:tests?\s+)?pass(?:ed|ing)?\b/i.exec(out)?.[1] ?? 0)
  const errors = Number(/FAILED \((?:failures=(\d+))?/.exec(out)?.[1] ?? 0)
  if (failed || errors) return `${failed || errors} failed`
  const ran = Number(/Ran (\d+) tests? in [\d.]+s\s+OK/.exec(out)?.[1] ?? 0)
  if (ran) return ran === 1 ? '1 passed' : `all ${ran} passed`
  if (passed) return passed === 1 ? '1 passed' : `all ${passed} passed`
  return null
}

function act(name: string, input: Obj): Act {
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path)
  switch (name) {
    case 'Read': return { kind: 'read', text: '', file }
    case 'Write': return { kind: 'write', text: '', file }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': return { kind: 'edit', text: '', file }
    case 'Bash': {
      const command = str(input.command)
      if (TESTS.test(command)) return { kind: 'test', text: 'Ran the tests' }
      return { kind: 'run', text: cut(str(input.description) || command, 70) }
    }
    case 'WebSearch': return { kind: 'web', text: `Searched the web for “${cut(str(input.query), 50)}”` }
    case 'WebFetch': return { kind: 'web', text: `Read ${str(input.url).replace(/^https?:\/\//, '').split('/')[0] || 'a web page'}` }
    case 'Grep':
    case 'Glob':
    case 'LS': return { kind: 'other', text: 'Searched the files' }
    case 'Agent':
    case 'Task': return { kind: 'other', text: `Started a helper: ${cut(str(input.description) || 'a task', 50)}` }
    case 'AskUserQuestion': return { kind: 'other', text: 'Asked you a question' }
    case 'ExitPlanMode': return { kind: 'other', text: 'Showed you a plan' }
    default: return { kind: 'other', text: name.startsWith('mcp__') ? `Used ${name.split('__')[1]}` : '' }
  }
}

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

/** Neighbors of the same kind become one step: "Read 2 files". */
function group(acts: Act[], short: (p: string) => string): Step[] {
  const out: Step[] = []
  let i = 0
  while (i < acts.length) {
    const a = acts[i]!
    let j = i + 1
    while (j < acts.length && acts[j]!.kind === a.kind && (a.kind !== 'other' || acts[j]!.text === a.text)) j++
    const run = acts.slice(i, j)
    const bad = run.filter((x) => x.bad).length
    if (a.kind === 'read' || a.kind === 'edit' || a.kind === 'write') {
      const files = [...new Set(run.map((x) => short(x.file ?? '')).filter(Boolean))]
      out.push({ text: `${{ read: 'Read', edit: 'Changed', write: 'Wrote' }[a.kind]} ${many(files.length || run.length, 'file', 'files')}${bad ? `, ${bad} did not work` : ''}`, ...(files.length ? { files } : {}), ...(bad ? { bad: true } : {}) })
    } else if (a.kind === 'test') {
      // Only the last run says where things stand.
      const last = run.at(-1)!
      out.push({ text: `Ran the tests${run.length > 1 ? ` ${run.length} times` : ''}${last.detail ? `, ${last.detail}` : last.bad ? ', and they failed' : ''}`, ...(last.bad ? { bad: true } : {}) })
    } else if (a.kind === 'run' && run.length > 3) {
      out.push({ text: `Ran ${run.length} commands${bad ? `, ${bad} failed` : ''}`, ...(bad ? { bad: true } : {}) })
    } else if (a.kind === 'other') {
      if (a.text) out.push({ text: run.length > 1 ? `${a.text} (${run.length} times)` : a.text, ...(bad ? { bad: true } : {}) })
    } else for (const x of run) out.push({ text: `${a.kind === 'run' ? 'Ran: ' : ''}${x.text}${x.bad ? ', which failed' : ''}`, ...(x.bad ? { bad: true } : {}) })
    i = j
  }
  return out
}

const MARK = /^\s*(#+|[-*>]|\d+[.)])\s+/
/** The first thing it says, without Markdown marks. A sentence can run over several lines. A heading or a list item is one. */
export function firstLine(text: string, max = 140): string {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]!
    if (!MARK.test(l) && l.trim()) while (l.length < max && lines[i + 1]?.trim() && !MARK.test(lines[i + 1]!) && !/^\s*(```|\|)/.test(lines[i + 1]!)) l += ` ${lines[++i]!.trim()}`
    const t = l.replace(MARK, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]+/g, '').trim()
    if (/[\p{L}\p{N}]/u.test(t)) return cut(t, max)
  }
  return ''
}

const textOf = (content: unknown): string => (typeof content === 'string' ? content : arr(content).filter((b) => b.type === 'text').map((b) => str(b.text)).join('\n'))

type Open = Omit<Request, 'steps'> & { acts: Act[]; closing: string }

/** Reads a session as it grows. Feed it lines, in order, and ask for the story so far. */
export class SessionReader {
  private requests: Open[] = []
  private calls = new Map<string, Act>()
  private files = new Set<string>()
  private tasks = new Map<string, { text: string; open: boolean }>()
  private skipped = 0
  private title: string | null = null
  private recap: string | null = null
  /** Newer files say who wrote each message. Once one does, a message that does not say was not typed by you. */
  private saysWho = false
  private root: string

  constructor(folder = '') {
    this.root = folder.replace(/\/+$/, '')
  }

  feed(line: string): void {
    if (!line.trim()) return
    let e: Obj
    try {
      e = obj(JSON.parse(line))
    } catch {
      this.skipped++
      return
    }
    if (e.type === 'ai-title' && str(e.aiTitle)) this.title = str(e.aiTitle)
    if (e.type === 'custom-title' && str(e.customTitle)) this.title = str(e.customTitle)
    // Helpers write in the same file. Their steps are not the answer to what you asked.
    if (e.isSidechain === true) return
    const now = this.requests.at(-1)
    const at = time(e.timestamp)

    if (e.type === 'system') {
      if (e.subtype === 'away_summary') this.recap = str(e.content) || this.recap
      if (e.subtype === 'turn_duration' && now && now.how === 'open') {
        now.end = at
        now.how = 'finished'
      }
    } else if (e.type === 'user') this.person(e, now, at)
    else if (e.type === 'assistant' && now) this.claude(e, now, at)
  }

  private person(e: Obj, now: Open | undefined, at: number): void {
    const m = obj(e.message)
    const results = arr(m.content).filter((b) => b.type === 'tool_result')
    for (const r of results) {
      const task = this.tasks.get(str(r.tool_use_id))
      const number = task && (/#(\d+)/.exec(textOf(r.content))?.[1] ?? null)
      if (task && number) {
        this.tasks.delete(str(r.tool_use_id))
        this.tasks.set(number, task)
      }
      const call = this.calls.get(str(r.tool_use_id))
      if (!call) continue
      // It never ran, so it neither worked nor failed.
      if (obj(e.permissionDecision).decision === 'reject' || (r.is_error === true && /doesn't want to (proceed|take this action)/.test(textOf(r.content)))) {
        const what = { read: 'read a file', edit: 'change a file', write: 'write a file', run: 'run a command', test: 'run the tests', web: 'use the web', other: 'do that' }[call.kind]
        Object.assign(call, { kind: 'other', text: `Was not allowed to ${what}` })
        delete call.file
        continue
      }
      if (r.is_error === true) call.bad = true
      if (call.kind === 'test') {
        const detail = testResult(textOf(r.content))
        if (detail) {
          call.detail = detail
          call.bad = detail.endsWith('failed')
        }
      }
    }
    if (results.length) return
    const text = textOf(m.content)
    if (text.startsWith('[Request interrupted')) {
      if (now) {
        now.how = 'stopped'
        now.end = at
      }
      return
    }
    const origin = obj(e.origin).kind
    if (origin !== undefined) this.saysWho = true
    const looksTyped = !/^\s*<[a-z][\w-]*>/.test(text) || text.startsWith('<pasted_content')
    const person = e.isMeta !== true && e.isCompactSummary !== true && (origin === undefined ? !this.saysWho && looksTyped && !text.startsWith('This session is being continued from a previous conversation') : origin === 'human')
    const ask = plainPrompt(text)
    if (person && ask && !/^<(command|local-command)/.test(ask)) this.requests.push({ at, end: null, ask, how: 'open', last: '', closing: '', acts: [] })
    else if (now && origin === 'task-notification') {
      // Claude woke up by itself to carry on with the same request.
      now.acts.push({ kind: 'other', text: 'Background work finished' })
      now.how = 'open'
      now.end = null
    }
  }

  private claude(e: Obj, now: Open, at: number): void {
    const m = obj(e.message)
    if (e.isApiErrorMessage === true) {
      now.how = 'failed'
      now.end = at
      now.last = firstLine(textOf(m.content))
      return
    }
    for (const b of arr(m.content)) {
      if (b.type === 'text' && str(b.text).trim()) {
        now.closing = str(b.text)
        now.last = firstLine(now.closing)
        now.end = at
      }
      if (b.type !== 'tool_use') continue
      const name = str(b.name)
      const input = obj(b.input)
      if (name === 'TodoWrite') {
        this.tasks.clear()
        arr(input.todos).forEach((t, i) => this.tasks.set(String(i), { text: str(t.content), open: t.status !== 'completed' }))
        continue
      }
      if (name === 'TaskCreate') {
        // Its number comes back with the result. Until then it goes by the call.
        this.tasks.set(str(b.id), { text: str(input.subject), open: true })
        continue
      }
      if (name === 'TaskUpdate') {
        const t = this.tasks.get(str(input.taskId))
        if (t && ['completed', 'deleted'].includes(str(input.status))) t.open = false
        continue
      }
      const a = act(name, input)
      if (a.file) this.files.add(a.file)
      this.calls.set(str(b.id), a)
      now.acts.push(a)
    }
  }

  /** Claude Code's own name for the session. */
  name(): string | null {
    return this.title
  }

  trace(): Trace {
    const short = (p: string): string => (this.root && p.startsWith(this.root + '/') ? p.slice(this.root.length + 1) : p)
    return {
      requests: this.requests.map(({ acts, at, end, ask, how, last }, i) => {
        // An older request that never said it ended was simply followed by the next one.
        const over = i < this.requests.length - 1
        return { at, end: how === 'open' && !over ? null : end, ask, how: how === 'open' && over ? 'finished' : how, last, steps: group(acts, short) }
      }),
      files: this.files.size,
      skipped: this.skipped,
      title: this.title,
      recap: this.recap,
      todo: [...this.tasks.values()].filter((t) => t.open && t.text).map((t) => t.text)
    }
  }

  /**
   * What was done and what comes next, without any AI: what the record says
   * happened, and Claude's own closing words.
   */
  note(st: AgentState, why: string | null, closing?: string): { done: string[]; next: string[] } {
    const last = this.requests.at(-1)
    if (!last) return { done: [], next: [] }
    const words = closing ?? last.closing
    const todo = [...this.tasks.values()].filter((t) => t.open && t.text).map((t) => t.text)
    const facts = factsOf(last.acts)
    // Nothing of this request is done yet, so the one before it is what was.
    const soFar = facts.length ? facts : this.requests.slice(-2, -1).map((r) => r.ask)
    if (st === 'work') return { done: soFar, next: [last.ask, ...todo.slice(0, 1)] }
    if (st === 'ask') return { done: soFar, next: [why ?? 'Needs your OK'] }
    // Your question was answered. That is what was done, when nothing else was.
    const done = facts.length ? facts : [`Answered: ${last.ask}`]
    const asks = question(words)
    const next = asks ? [asks, ...todo.slice(0, 1)] : todo.length ? todo.slice(0, 2) : [last.how === 'stopped' ? 'You stopped it. Tell it what to do' : 'You look it over']
    return { done, next }
  }
}

export function readSession(lines: Iterable<string>, folder = ''): Trace {
  const r = new SessionReader(folder)
  for (const l of lines) r.feed(l)
  return r.trace()
}

/** The question Claude ended with, if it ended with one. */
export function question(text: string): string | null {
  const paragraphs = text.trim().split(/\n\s*\n/)
  // Only the end counts. A question in the middle was usually answered.
  for (const p of paragraphs.slice(-2).reverse()) {
    const end = p.lastIndexOf('?')
    if (end < 0) continue
    // A question longer than this is not one we could show. Looking no further back also keeps this quick.
    const plain = p.slice(Math.max(0, end - 300), end + 1).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`#>]+/g, '').replace(/\s+/g, ' ')
    const from = Math.max(...['. ', '! ', '? ', ': '].map((m) => plain.lastIndexOf(m, plain.length - 2)))
    const asks = plain.slice(from < 0 ? 0 : from + 2).trim()
    // Asked of you, and not a line from something it wrote for others.
    if (/\b(you|your|shall I|should I|want me|okay to|ok to)\b/i.test(asks)) return asks.replace(/^(?:and|so|or|but)\s+/i, '').replace(/^./, (c) => c.toUpperCase())
  }
  return null
}

const base = (p: string): string => p.split('/').pop() ?? p

/** The two facts worth a bullet. Changes and tests say more than reading does. */
function factsOf(acts: Act[]): string[] {
  const out: string[] = []
  const files = (kind: Act['kind']): string[] => [...new Set(acts.filter((a) => a.kind === kind && a.file && !a.bad).map((a) => a.file!))]
  const named = (verb: string, all: string[]): void => {
    if (all.length === 1) out.push(`${verb} ${base(all[0]!)}`)
    else if (all.length === 2 && `${verb} ${base(all[0]!)} and ${base(all[1]!)}`.length <= 40) out.push(`${verb} ${base(all[0]!)} and ${base(all[1]!)}`)
    else if (all.length > 1) out.push(`${verb} ${all.length} files`)
  }
  const wrote = files('write')
  named('Wrote', wrote)
  // A file it wrote and then touched up is still just a file it wrote.
  named('Changed', files('edit').filter((f) => !wrote.includes(f)))
  const test = acts.filter((a) => a.kind === 'test').at(-1)
  if (test) out.splice(1, 1)
  if (test) out.push(test.detail ? `Tests: ${test.detail}` : test.bad ? 'Ran the tests, and they failed' : 'Ran the tests')
  if (out.length < 2) named('Read', files('read'))
  if (out.length < 2 && acts.some((a) => a.kind === 'web')) out.push('Looked on the web')
  const ran = acts.filter((a) => a.kind === 'run')
  if (!out.length && ran.length) out.push(many(ran.length, 'command run', 'commands run'))
  return out.slice(0, 2)
}
