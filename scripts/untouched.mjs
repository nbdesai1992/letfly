// Proves a test run left the person's own files alone. `save` before, `check` after.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const files = ['.claude/settings.json', '.claude.json', '.zshrc', '.zprofile', '.zshenv', '.zlogin', '.zsh_history', '.bashrc', '.bash_profile', '.bash_history', '.profile', '.viminfo', '.config/fish/config.fish', '.local/share/fish/fish_history']
// Claude's own state file changes whenever any Claude session runs, so only our traces matter there.
const state = Object.fromEntries(files.map((f) => {
  const p = join(homedir(), f)
  if (!existsSync(p)) return [f, 'absent']
  const text = readFileSync(p)
  if (f === '.claude.json' || f.includes('history')) return [f, `traces:${(text.toString('latin1').match(/\/tmp\/l[fhb]-/g) ?? []).length}`]
  return [f, createHash('sha256').update(text).digest('hex')]
}))
const at = join(import.meta.dirname, '../test-results/untouched.json')
if (process.argv[2] === 'save') {
  mkdirSync(join(at, '..'), { recursive: true })
  writeFileSync(at, JSON.stringify(state))
} else {
  const was = JSON.parse(readFileSync(at, 'utf8'))
  const changed = files.filter((f) => was[f] !== state[f])
  console.log(changed.length ? `CHANGED: ${changed.join(', ')}` : `${files.length} personal files unchanged`)
  process.exit(changed.length ? 1 : 0)
}
