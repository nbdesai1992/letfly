// Every check there is, in one table. `npm run verify`
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const bin = (n) => join(root, 'node_modules/.bin', n)
const app = join(root, 'dist/mac-arm64/Letfly.app')
const rows = []
const t0 = Date.now()

function run(name, cmd, args, { env = {}, read = () => '' } = {}) {
  const at = Date.now()
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d))
    p.on('close', (code) => {
      const good = code === 0
      let text = ''
      try {
        text = read(out) || ''
      } catch {}
      rows.push([name, good ? 'pass' : 'FAIL', text, `${((Date.now() - at) / 1000).toFixed(1)} s`])
      console.log(`${good ? 'pass' : 'FAIL'}  ${name}${text ? `: ${text}` : ''}`)
      if (!good) console.log([...new Set(out.split('\n').filter((l) => /✘|FAIL|Error:|expect\(/.test(l)))].slice(0, 30).join('\n'), '\n...\n', out.split('\n').slice(-40).join('\n'))
      ok(good)
    })
  })
}
const last = (re) => (out) => out.match(re)?.[0] ?? ''
const count = (out) => {
  const n = (w) => Number(out.match(new RegExp(`Tests .*?(\\d+) ${w}`))?.[1] ?? out.match(new RegExp(`\\n\\s+(\\d+) ${w}`))?.[1] ?? 0)
  return [`${n('passed')} passed`, n('failed') && `${n('failed')} failed`, (n('skipped') || n('flaky')) && `${n('skipped') + n('flaky')} skipped or flaky`].filter(Boolean).join(', ')
}

await run('Personal files, before', 'node', ['scripts/untouched.mjs', 'save'])
rows.pop()
await Promise.all([
  run('Types', bin('tsc'), ['-p', '.'], { read: () => 'no errors' }),
  run('Lint', bin('oxlint'), ['--deny-warnings'], { read: last(/Found .*/) }),
  run('Secrets search', 'node', ['scripts/secrets.mjs'], { read: (o) => o.trim().split('\n')[0] }),
  run('Notices', 'node', ['scripts/notices.mjs', '--check'], { read: (o) => o.trim() }),
  run('Unit tests', bin('vitest'), ['run', '--project', 'unit', '--coverage'], { read: (o) => `${count(o)}, ${o.match(/All files\s*\|[^|]*\|[^|]*\|[^|]*\|\s*([\d.]+)/)?.[1]}% of src/core covered` }),
  run('Build', bin('electron-vite'), ['build'])
])
rmSync(join(root, 'dist'), { recursive: true, force: true })
if (await run('Package', bin('electron-builder'), ['--mac', 'dir', '--arm64', '--publish', 'never'])) {
  await Promise.all([
    run('Host tests', bin('vitest'), ['run', '--project', 'host'], { read: count }),
    run('App tests, on the packaged app', bin('playwright'), ['test'], { env: { LETFLY_APP: app }, read: count })
  ])
  rmSync(join(root, 'test-results/numbers'), { recursive: true, force: true })
  // Shared machines, such as the ones GitHub lends, are too uneven to time anything on.
  if (!process.argv.includes('--no-limits')) await run('Limits, on the packaged app', bin('playwright'), ['test'], { env: { LETFLY_APP: app, LETFLY_LIMITS: '1' }, read: count })
}
await run('Personal files unchanged', 'node', ['scripts/untouched.mjs', 'check'], { read: (o) => o.trim() })

const read = (f) => (existsSync(join(root, 'test-results', f)) ? JSON.parse(readFileSync(join(root, 'test-results', f), 'utf8')) : null)
const numbers = join(root, 'test-results/numbers')
const limits = (existsSync(numbers) ? readdirSync(numbers) : []).map((f) => read(`numbers/${f}`)).sort((a, b) => a.at.localeCompare(b.at)).map((l) => [`  ${l.name}`, l.ok ? 'pass' : 'MISSED', `${l.value} (limit: ${l.limit})`, ''])
const long = [2, 26].map((h) => {
  const r = read(`hours-${h}.json`)
  if (!r) return [`${h} hour test`, 'not run', '', '']
  const text = `${r.typed} inputs, ${r.missed} dropped, ${r.lost} terminals lost, ${r.crashes ?? 0} crashes, slowest ${r.slowestMs} ms${r.sleeps ? `, slept ${r.sleeps} times` : ''}`
  return [`${h} hour test (last result)`, r.ok ? (r.done ? 'pass' : `running, ${r.ranHours} h`) : 'FAIL', text, '']
})
const i = rows.findIndex((r) => r[0].startsWith('Limits'))
const table = [['Check', 'Result', 'Detail', 'Time'], ...rows.slice(0, i + 1), ...limits, ...rows.slice(i + 1), ...long]
const w = [0, 1, 2, 3].map((c) => Math.max(...table.map((r) => r[c].length)))
console.log(`\nLetfly ${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}, ${new Date().toLocaleString('en-US')}\n`)
for (const [k, r] of table.entries()) {
  console.log(r.map((x, c) => x.padEnd(w[c])).join('  ').trimEnd())
  if (!k) console.log(w.map((x) => '-'.repeat(x)).join('  '))
}
const bad = table.filter((r) => ['FAIL', 'MISSED'].includes(r[1]))
console.log(`\n${bad.length ? `NOT PASSING: ${bad.map((r) => r[0].trim()).join(', ')}` : 'EVERYTHING PASSES'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
process.exit(bad.length ? 1 : 0)
