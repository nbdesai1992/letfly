import { cut } from './names'

/**
 * What a Claude Code session is doing, worked out from the events it sends.
 *
 * ready  waiting for a first request
 * work   doing something, or waiting on work it left running
 * ask    needs you: a permission, a question, or an error only you can fix
 * back   finished, and you have not looked yet
 * read   finished and looked at, or stopped by you. Still waiting for a reply
 * done   you said it needs nothing more
 */
export type AgentState = 'ready' | 'work' | 'ask' | 'back' | 'read' | 'done'

export interface Note {
  done: string[]
  next: string[]
}

export interface Agent {
  session: string
  /** Claude Code's own record of the session. */
  file: string
  st: AgentState
  /** When it entered this state. */
  at: number
  asked: string | null
  askedAt: number | null
  title: string | null
  /** In plain words, what it needs or is waiting for. */
  why: string | null
  /** Pieces of background work still running. */
  left: number
  note: Note | null
  /** No events reach us, so this is a guess from the window title and the bell. */
  approx: boolean
}

/** How Claude Code titles its window: a turning mark while it works, a star when it is idle, then a name. */
const TITLE = /^([✳✻✶✢·*]|[\u2800-\u28ff◐-◓])\s+(.*)$/u
export const isClaudeTitle = (title: string): boolean => TITLE.test(title)

/** What just became worth telling someone about. */
export type News = 'back' | 'ask' | null

export type ClaudeEvent = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null) : [])
const key = (e: ClaudeEvent): string => JSON.stringify(e.tool_input ?? null)
const ANSWERED_BY_TOOL = ['AskUserQuestion', 'ExitPlanMode']

/** Programs that never end by themselves. Claude is finished even though they are still running. */
export const isServer = (command: string): boolean =>
  /\b(dev|serve|server|start|watch|preview|storybook)\b|--watch\b|http\.server|\btail\b.*\s-[a-zA-Z]*[fF]|\b(vite|nodemon|uvicorn|gunicorn|webpack-dev-server|ngrok)\b|\bflask\b.*\brun\b|\brails\b\s+s\b|docker\s+compose\s+up/.test(command) &&
  !/\b(npm|pnpm|yarn|bun)\b\s+(run\s+)?(test|build|lint)\b/.test(command)

const FAILED: Record<string, string> = {
  rate_limit: 'Reached a usage limit',
  authentication_failed: 'Needs you to sign in again',
  oauth_org_not_allowed: 'Needs you to sign in again',
  account_on_hold: 'There is a problem with the account',
  billing_error: 'There is a billing problem',
  model_not_found: 'The model is not available',
  server_error: 'Claude’s servers had a problem',
  max_output_tokens: 'The answer ran out of room',
  cloud_credential_error: 'Needs you to sign in again'
}

/** "Wants to run a command" says enough. The command itself is on the screen. */
export function wants(tool: string): string {
  if (tool === 'AskUserQuestion') return 'Asked you a question'
  if (tool === 'ExitPlanMode') return 'Has a plan for you to approve'
  if (tool === 'Bash') return 'Wants to run a command'
  if (['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(tool)) return 'Wants to change a file'
  if (tool === 'Read') return 'Wants to read a file'
  if (tool === 'WebFetch' || tool === 'WebSearch') return 'Wants to use the web'
  if (tool.startsWith('mcp__')) return `Wants to use ${tool.split('__')[1] ?? 'a tool'}`
  return 'Needs your OK'
}

/** The person's words, without the wrapping Claude Code adds around pastes and reminders. */
export function plainPrompt(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .trim()
}

/** Follows one terminal. Every method takes the time, so it can be tested without waiting. */
export class Tracker {
  agent: Agent | null = null
  /** A plain program rang the bell, which is how it says it is finished. */
  rang: number | null = null

  private pending: { tool: string; key: string }[] = []
  private submitAt = 0
  private typedAt = 0

  private go(st: AgentState, now: number, why: string | null = null, left = 0): void {
    const a = this.agent!
    // Moving from one question to the next keeps the time of the first.
    this.agent = { ...a, st, at: a.st === st && st === 'ask' ? a.at : now, why, left }
    if (st !== 'ask') this.pending = []
  }

  private fresh(e: ClaudeEvent, now: number): void {
    this.rang = null
    this.pending = []
    this.agent = { session: str(e.session_id), file: str(e.transcript_path), st: 'ready', at: now, asked: null, askedAt: null, title: str(e.session_title) || null, why: null, left: 0, note: null, approx: false }
  }

  event(e: ClaudeEvent, now: number): News {
    const name = str(e.hook_event_name)
    const session = str(e.session_id)
    if (name === 'SessionStart') {
      // Compacting happens in the middle of work and changes nothing.
      if (str(e.source) === 'compact' && this.agent) this.agent = { ...this.agent, session, file: str(e.transcript_path) || this.agent.file }
      else this.fresh(e, now)
      return null
    }
    if (name === 'SessionEnd') {
      // After clear or resume, a new session starts at once.
      if (this.agent && this.agent.session === session && !['clear', 'resume'].includes(str(e.reason))) this.gone()
      return null
    }
    // Some events are sent while Claude carries on, and can arrive after their session is over.
    if (this.agent && this.agent.session !== session && name !== 'UserPromptSubmit') return null
    if (!this.agent || this.agent.approx || this.agent.session !== session) {
      if (['PostToolUse', 'PostToolUseFailure', 'Notification', 'CwdChanged'].includes(name)) return null
      this.fresh(e, now)
    }
    const a = this.agent!

    switch (name) {
      case 'UserPromptSubmit': {
        const text = plainPrompt(str(e.prompt))
        // Claude also starts turns by itself, when background work ends or a timer goes off.
        const person = this.typedAt > this.submitAt && !/^<[a-z][\w-]*>/.test(text)
        this.submitAt = now
        if (person && text) this.agent = { ...a, asked: text.slice(0, 2000), askedAt: now, title: a.title ?? cut(text, 40) }
        this.go('work', now)
        return null
      }
      case 'PreToolUse':
      case 'PermissionRequest': {
        const tool = str(e.tool_name)
        if (name === 'PreToolUse' && !ANSWERED_BY_TOOL.includes(tool)) return null
        const was = a.st
        // The same question can be announced twice, before it is shown and as it is shown.
        if (!this.pending.some((p) => p.tool === tool && (p.key === key(e) || ANSWERED_BY_TOOL.includes(tool)))) this.pending.push({ tool, key: key(e) })
        this.go('ask', now, wants(this.pending[0]!.tool))
        return was === 'ask' ? null : 'ask'
      }
      case 'Notification':
        if (!str(e.notification_type).startsWith('elicitation') || a.st === 'ask') return null
        this.pending = [{ tool: 'elicitation', key: '' }]
        this.go('ask', now, 'Asked you a question')
        return 'ask'
      case 'ElicitationResult':
        this.answered((p) => p.tool === 'elicitation', now)
        return null
      case 'PostToolUse':
      case 'PostToolUseFailure':
      case 'PermissionDenied': {
        // Only the tool that was waiting for an answer ends the wait. Others can finish beside it.
        const tool = str(e.tool_name)
        this.answered((p) => p.tool === tool && (p.key === key(e) || ANSWERED_BY_TOOL.includes(tool)), now)
        return null
      }
      case 'Stop': {
        const left = list(e.background_tasks).filter((t) => !(t.type === 'shell' && isServer(str(t.command)))).length + list(e.session_crons).filter((c) => c.recurring === false).length
        if (left > 0) {
          this.go('work', now, 'Waiting on background work', left)
          return null
        }
        if (a.st === 'read' || a.st === 'done') return null
        this.go('back', now)
        return 'back'
      }
      case 'StopFailure':
        this.go('ask', now, FAILED[str(e.error)] ?? 'Stopped with an error')
        return 'ask'
      case 'Interrupt':
        // You stopped it, so it is not news. Anything else that stops it is.
        if (str(e.source) === 'user') {
          this.go('read', now)
          return null
        }
        this.go('back', now, 'Stopped before it finished')
        return 'back'
      default:
        return null
    }
  }

  private answered(which: (p: { tool: string; key: string }) => boolean, now: number): void {
    if (this.agent?.st !== 'ask') return
    const i = this.pending.findIndex(which)
    if (i < 0) return
    this.pending.splice(i, 1)
    if (this.pending.length) this.agent = { ...this.agent, why: wants(this.pending[0]!.tool) }
    else this.go('work', now)
  }

  /** Keys sent to the terminal. True when they changed something. */
  typed(data: string, now: number): boolean {
    // Escape then Return is a new line, not an answer.
    if (data.endsWith('\r') && !data.endsWith('\x1b\r')) this.typedAt = now
    const first = this.pending[0]
    // A permission prompt is answered with Enter, a number, or y and n. A question waits for its own result.
    if (this.agent?.st !== 'ask' || !first || [...ANSWERED_BY_TOOL, 'elicitation'].includes(first.tool) || !/^(\r|[1-9yn])$/i.test(data)) return false
    this.pending.shift()
    if (this.pending.length) this.agent = { ...this.agent, why: wants(this.pending[0]!.tool) }
    else this.go('work', now)
    return true
  }

  /** The shell is back at its prompt, so nothing is running in it. */
  gone(): boolean {
    this.pending = []
    if (!this.agent) return false
    this.agent = null
    return true
  }

  /** Someone read to the end. */
  seen(now: number): boolean {
    if (this.rang !== null) {
      this.rang = null
      return true
    }
    if (this.agent?.st !== 'back') return false
    this.go('read', now, this.agent.why)
    return true
  }

  unread(now: number): boolean {
    if (this.agent?.st !== 'read' && this.agent?.st !== 'done') return false
    // Back to the time it finished, not the time you changed your mind.
    const at = this.agent.at
    this.go('back', now, this.agent.why)
    this.agent = { ...this.agent!, at }
    return true
  }

  done(now: number): boolean {
    if (this.agent?.st !== 'read' && this.agent?.st !== 'back') return false
    this.go('done', now)
    return true
  }

  bell(now: number): News {
    if (this.agent) {
      if (!this.agent.approx || this.agent.st !== 'work') return null
      this.go('back', now)
      return 'back'
    }
    this.rang = now
    return 'back'
  }

  /** Claude is running but sends no events, because of a company policy or a setting. Guess from its window title. */
  guess(title: string, now: number): News {
    if (!this.agent) {
      this.fresh({}, now)
      this.agent = { ...this.agent!, approx: true }
    }
    if (!this.agent!.approx) return null
    const [, mark, name] = TITLE.exec(title) ?? []
    if (!mark) return null
    if (name && name !== 'Claude Code' && name !== this.agent!.title) this.agent = { ...this.agent!, title: cut(name, 40) }
    const busy = /[\u2800-\u28ff◐-◓]/u.test(mark)
    if (busy && this.agent!.st !== 'work') this.go('work', now)
    else if (!busy && this.agent!.st === 'work') {
      this.go('back', now)
      return 'back'
    }
    return null
  }

  tell(patch: Partial<Pick<Agent, 'title' | 'note'>>): void {
    if (this.agent) this.agent = { ...this.agent, ...patch }
  }
}
