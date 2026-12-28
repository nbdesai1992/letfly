import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Live } from './kit'
import { sleep, until } from '../host/kit'

/** Keep the shape, drop the words. */
function shape(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => shape(x))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [/^[A-Za-z_][\w-]*$/.test(k) ? k : '<question>', shape(x, k)]))
  if (typeof v !== 'string') return v
  if (/^(hook_event_name|source|reason|tool_name|permission_mode|type|status|notification_type|interrupt_source|error|level)$/.test(key)) return v
  return `<${key || 'text'}>`
}

it('reports asked, finished, needs you, interrupted, cleared, background work and resumed', async () => {
  const c = new Live()
  // Only these two harmless commands may run without asking.
  await c.start(`--permission-mode default --allowedTools 'Bash(sleep 12)' 'Bash(echo:*)'`)
  const mark = () => c.events.length
  const log: Record<string, unknown[]> = {}
  const keep = (name: string, from: number) => (log[name] = c.events.slice(from).map(({ at: _a, term: _t, ...e }) => shape(e)))

  let n = mark()
  await c.say('Reply with just the word ok')
  await c.wait('Stop', n)
  keep('asked-and-finished', n)

  n = mark()
  await c.say('Use the Bash tool to run exactly: touch made-by-claude.txt')
  await c.wait('PermissionRequest', n)
  await sleep(8000) // long enough for the slower notification too
  c.rig.type(c.id, '\x1b') // no
  await until('an end', () => c.events.slice(n).some((e) => ['Stop', 'Interrupt'].includes(e.hook_event_name)))
  await sleep(800)
  keep('permission-refused', n)

  n = mark()
  await c.say('Use the Bash tool to run exactly: echo hello')
  await c.wait('Stop', n)
  keep('allowed-tool', n)

  n = mark()
  await c.say('Use the AskUserQuestion tool to ask me whether I prefer red or blue. Then reply with my answer only.')
  await c.wait('PreToolUse', n)
  await sleep(1500)
  c.rig.type(c.id, '\r')
  await c.wait('Stop', n)
  keep('question', n)

  n = mark()
  await c.say('Write a 600 word story about a lighthouse')
  await c.wait('UserPromptSubmit', n)
  await sleep(4000)
  c.rig.type(c.id, '\x1b')
  await c.wait('Interrupt', n)
  keep('interrupted', n)

  n = mark()
  await c.say('Use the Bash tool with run_in_background set to true to run: sleep 12. Then reply with just the word started, without waiting.')
  await c.wait('Stop', n)
  await sleep(20_000)
  keep('background', n)

  n = mark()
  await c.say('/clear')
  await c.wait('SessionStart', n, (e) => e.source === 'clear')
  keep('cleared', n)

  n = mark()
  await c.say('Reply with just the word done')
  await c.wait('Stop', n)
  await c.say('/exit')
  await c.wait('SessionEnd', n)
  await sleep(500)
  n = mark()
  await c.start('--continue', 'resumed')
  keep('resumed', n)

  writeFileSync(join(import.meta.dirname, '../fixtures/claude-events.json'), JSON.stringify(log, null, 1) + '\n')
  const lines = []
  for (const [k, list] of Object.entries(log))
    lines.push(k.padEnd(20), (list as any[]).map((e) => [e.hook_event_name, e.source ?? e.reason ?? e.tool_name ?? e.notification_type, e.background_tasks?.length ? `bg:${e.background_tasks.length}` : ''].filter(Boolean).join(':')).join('  '))
  writeFileSync('/tmp/lf-events.txt', lines.join('\n'))
  expect(Object.keys(log)).toHaveLength(8)
  await c.end()
}, 400_000)
