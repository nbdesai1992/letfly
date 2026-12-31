import { describe, expect, it } from 'vitest'
import { keptFlags } from './flags'

const kept = (c: string | null): string => {
  const { args, lost } = keptFlags(c)
  return args.map((a) => `[${a}]`).join('') + (lost ? ' lost' : '')
}

describe('starting Claude Code again the way it was', () => {
  it('keeps the options of the session, and drops the first message', () => {
    expect(kept('claude')).toBe('')
    expect(kept(null)).toBe('')
    expect(kept('claude --model opus --permission-mode plan "fix the typo"')).toBe('[--model][opus][--permission-mode][plan]')
    expect(kept(`claude --add-dir ../a '../b c' --verbose go`)).toBe('[--add-dir][../a][../b c][--verbose]')
    expect(kept('/usr/local/bin/claude --model=opus --allowedTools "Bash(git *)" Edit')).toBe('[--model=opus][--allowedTools][Bash(git *)][Edit]')
    expect(kept('claude --append-system-prompt "say \\"hi\\" to a\\\\b"')).toBe('[--append-system-prompt][say "hi" to a\\b]')
    expect(kept('claude --model a\\ b -- --model c')).toBe('[--model][a b]')
    expect(kept('claude --model')).toBe(' lost')
  })
  it('knows which conversation it is without being told', () => {
    expect(kept('claude --resume 1234 --model opus')).toBe('[--model][opus]')
    expect(kept('claude -r --model opus')).toBe('[--model][opus]')
    expect(kept('claude -c --fork-session')).toBe('')
    expect(kept('claude --session-id=1')).toBe('')
  })
  it('reads the last command on the line', () => {
    expect(kept('cd proj && claude --model opus')).toBe('[--model][opus]')
    expect(kept('clear; claude')).toBe('')
  })
  it('says so when something could not be kept', () => {
    expect(kept('cc')).toBe(' lost')
    expect(kept('FOO=1 claude --model opus')).toBe('[--model][opus] lost')
    expect(kept('claude --something-new --model opus')).toBe('[--model][opus] lost')
    for (const c of ['claude --model $M', 'claude --model "$M"', "claude 'open", 'claude "open', 'claude --add-dir ~/x', 'claude | tee x', 'claude \\', 'claude --mcp-config <(x)', 'claude # note']) expect(kept(c)).toBe(' lost')
    expect(kept('claude --add-dir a~b#c')).toBe('[--add-dir][a~b#c]')
  })
})
