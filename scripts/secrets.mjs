// Looks for keys, tokens and personal paths in every version of every file ever committed here.
import { execFileSync } from 'node:child_process'
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 })
const rules = [
  ['Anthropic key', /sk-ant-[a-zA-Z0-9_-]{20,}/],
  ['OpenAI key', /\bsk-(proj-)?[a-zA-Z0-9]{32,}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Personal email', /[a-z0-9._%+-]+@(gmail|icloud|me|outlook|yahoo)\.com/i],
  ['Personal path', /\/Users\/(?!me\b|you\b|someone\b)[a-z][a-z0-9]+\//]
]
const found = []
let commit = ''
let file = ''
for (const line of git('log', '--all', '-p', '--no-color', '--format=commit %H', '--', '.', ':!package-lock.json').split('\n')) {
  if (line.startsWith('commit ')) commit = line.slice(7, 15)
  else if (line.startsWith('+++ ')) file = line.slice(6)
  else if (line.startsWith('+')) for (const [name, re] of rules) if (re.test(line)) found.push(`${name} in ${file} at ${commit}`)
}
const n = git('rev-list', '--all', '--count').trim()
console.log(found.length ? [...new Set(found)].join('\n') : `No secrets or personal details in ${n} commits`)
process.exit(found.length ? 1 : 0)
