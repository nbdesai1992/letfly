import { execFileSync, execSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { it } from 'vitest'
import { HostClient } from '../../src/host/client'
import type { HostRecord } from '../../src/host/server'
import { Terminal } from '@xterm/headless'
import { makeHome, sleep, until } from '../host/kit'

const root = resolve(import.meta.dirname, '../..')
const built = join(root, 'dist/mac-arm64/Letfly.app')
const place = '/tmp/lf-place'
const app = join(place, 'Letfly.app')
const data = '/tmp/lf-proof'
const out = '/tmp/lf-proof.txt'
const say = (s: string) => appendFileSync(out, s + '\n')
const recs = (): HostRecord[] => existsSync(join(data, 'run')) ? readdirSync(join(data, 'run')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(data, 'run', f), 'utf8'))) : []

it('proofs 2 and 3', async () => {
  for (const p of [place, data, out, '/tmp/lf-second']) rmSync(p, { recursive: true, force: true })
  const home = makeHome()
  execSync(`mkdir -p ${place} && cp -Rc ${built} ${app}`)
  const launch = async (note = false) => {
    rmSync(join(data, 'proof.json'), { force: true })
    execFileSync('/usr/bin/open', ['-n', '--env', `LETFLY_DATA=${data}`, '--env', `HOME=${home}`, ...(note ? ['--env', 'LETFLY_NOTE=1'] : []), app])
    return until('the app', () => existsSync(join(data, 'proof.json')) && JSON.parse(readFileSync(join(data, 'proof.json'), 'utf8')), 20_000)
  }
  const quit = async () => {
    const pids = execSync(`/bin/ps -axo pid=,command= | grep "${place}/Letfly.app/Contents/MacOS/Letfly" | grep -v grep || true`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean).map((l) => parseInt(l))
    for (const p of pids) process.kill(p, 'SIGTERM')
    await until('the app to quit', () => !execSync(`/bin/ps -axo command= | grep "${place}/Letfly.app/Contents/MacOS" | grep -v grep || true`, { encoding: 'utf8' }).trim())
  }
  let screen: Terminal
  let c: HostClient
  const join1 = async () => {
    c = await HostClient.open(recs()[0]!)
    c.onMessage = (m) => {
      if (m.t !== 'snapshot') return
      screen = new Terminal({ cols: m.cols, rows: m.rows, scrollback: 10000, allowProposedApi: true })
      screen.write(m.data)
    }
    c.onData = (id, b) => screen?.write(b, () => c.send({ t: 'ack', id, bytes: b.length }))
    c.send({ t: 'attach', id: 'one' })
    await until('the screen', () => screen)
    await until('the shell', () => c.terms.get('one')?.ready)
  }
  const text = () => Array.from({ length: screen.buffer.active.length }, (_, i) => screen.buffer.active.getLine(i)!.translateToString(true)).join('\n')
  const run = async (cmd: string, ms = 20_000) => {
    const n = (await c.commands('one')).length
    c.send({ t: 'write', id: 'one', data: cmd + '\r' })
    return until(cmd, async () => { const r = (await c.commands('one'))[n]; return r?.ms != null ? r : null }, ms)
  }

  const first = await launch(true)
  say(`1  packaged app runs, Electron terminal host pid ${recs()[0]!.pid}, packaged ${first.packaged}`)
  await join1()
  const shellPid = c!.terms.get('one')!.pid
  await sleep(2500)
  say(`3  Mac notification from an unsigned app: ${existsSync(join(data, 'note.txt')) ? readFileSync(join(data, 'note.txt'), 'utf8') : 'no answer from macOS'}`)

  // ---- proof 3, from a terminal owned by the host
  const clip = execSync('/usr/bin/pbpaste')
  await run('echo letfly-clip | pbcopy; pbpaste > clip.txt', 5000)
  execSync('/usr/bin/pbcopy', { input: clip })
  say(`3  pbcopy and pbpaste: ${readFileSync(join(home, 'clip.txt'), 'utf8').trim() === 'letfly-clip' ? 'work' : 'FAILED'} (your clipboard was put back)`)
  // Another app, opened with `open`, that can tell us it really started.
  await run(`open -n --env LETFLY_DATA=/tmp/lf-second --env HOME=${home} ${app}`)
  const second = await until('the opened app', () => existsSync('/tmp/lf-second/proof.json'), 15_000).catch(() => false)
  say(`3  open starts another app: ${second ? 'yes' : 'FAILED'}`)
  execSync(`/bin/ps -axo pid=,command= | grep "lf-second" | grep -v grep | awk '{print $1}' | xargs kill 2>/dev/null || true`)
  // Playwright driving a visible browser, which a detached host has broken in another app.
  const chrome = execSync(`find ${homedir()}/Library/Caches/ms-playwright -maxdepth 6 -name 'Google Chrome for Testing' -path '*MacOS*' -type f | head -1`, { encoding: 'utf8' }).trim()
  writeFileSync(join(home, 'pw.cjs'), `const {chromium}=require(${JSON.stringify(join(root, 'node_modules/@playwright/test'))});(async()=>{const b=await chromium.launch({headless:false,executablePath:${JSON.stringify(chrome)}});const p=await b.newPage();await p.setContent('<title>seen</title><h1>Letfly test</h1>');const t=await p.title();const s=await p.screenshot();await b.close();require('fs').writeFileSync('pw.txt',t+' '+(s.length>1000))})().catch(e=>require('fs').writeFileSync('pw.txt','FAILED '+e.message.split('\\n')[0]))`)
  await run(`${process.execPath} pw.cjs`, 40_000)
  say(`3  Playwright opens a visible browser: ${readFileSync(join(home, 'pw.txt'), 'utf8')}`)
  await run(`K=${home}/t.keychain-db; security create-keychain -p x $K; security unlock-keychain -p x $K; security add-generic-password -a me -s letfly-proof -w found-it $K; security find-generic-password -s letfly-proof -w $K > key.txt; security delete-keychain $K`)
  say(`3  keychain (one of my own, not yours): ${readFileSync(join(home, 'key.txt'), 'utf8').trim()}`)
  for (const cmd of ['ssh -V', 'git --version', `${homedir()}/.local/bin/claude --version`]) {
    await run(`${cmd} > v.txt 2>&1`)
    say(`3  ${cmd.split('/').pop()}: ${readFileSync(join(home, 'v.txt'), 'utf8').trim()}`)
  }
  const icloud = `${homedir()}/Library/Mobile Documents/com~apple~CloudDocs/Documents`
  const list = async (when: string) => {
    const r = await run(`ls "${icloud}" > ls.txt 2> ls.err; wc -l < ls.txt > n.txt`, 90_000).catch(() => null)
    say(`3  iCloud Drive folder ${when}: ${r ? `${readFileSync(join(home, 'n.txt'), 'utf8').trim()} items ${readFileSync(join(home, 'ls.err'), 'utf8').trim()}` : 'waited 90 seconds for permission'}`)
  }
  await list('with the app open')

  // ---- proof 2
  c!.send({ t: 'write', id: 'one', data: 'i=0; while :; do i=$((i+1)); echo "n$i"; sleep 0.05; done\r' })
  await until('counting', () => text().includes('\nn20'))
  c!.close()
  await quit()
  say(`2  app quit. The host is still running: ${(() => { try { process.kill(recs()[0]!.pid, 0); return true } catch { return false } })()}`)
  // A newer build takes its place, the way an update would.
  const next = join(place, 'next.app')
  execSync(`cp -Rc ${built} ${next}`)
  writeFileSync(join(next, 'Contents/Resources/app/out/main/host.js'), readFileSync(join(next, 'Contents/Resources/app/out/main/host.js'), 'utf8') + '\n// newer\n')
  execSync(`codesign --force --deep -s - ${next} 2>/dev/null`)
  renameSync(app, join(place, 'old.app'))
  renameSync(next, app)
  rmSync(join(place, 'old.app'), { recursive: true })
  const again = await launch()
  say(`2  newer build opened, same shell: ${again.terms[0].pid === shellPid}, still running: ${again.terms[0].running?.startsWith('i=0')}`)
  screen = undefined as never
  await join1()
  const nums = () => [...text().matchAll(/^n(\d+)$/gm)].map((m) => Number(m[1]))
  const at = nums().at(-1)!
  await until('more', () => nums().at(-1)! > at + 10)
  const n = nums()
  say(`2  numbers 1 to ${n.at(-1)}, none missing: ${n.every((x, i) => x === i + 1)}`)
  c!.send({ t: 'write', id: 'one', data: '\x03' })
  await sleep(300)
  await list('after quitting and updating the app')
  writeFileSync(join(home, 'poem.txt'), Array.from({ length: 60 }, (_, i) => `verse ${i + 1}`).join('\n'))
  c!.send({ t: 'write', id: 'one', data: "vim -u NONE -i NONE -c 'set mouse=a ttymouse=sgr nocp' poem.txt\r" })
  await until('vim', () => text().includes('verse 5'))
  c!.close()
  await quit()
  await launch()
  await join1()
  await until('vim again', () => text().includes('verse 5'))
  c!.send({ t: 'write', id: 'one', data: '\x1b[<0;3;9M\x1b[<0;3;9m' })
  await until('the click', () => screen.buffer.active.cursorY === 8)
  say('2  vim redrawn after another restart, and a mouse click still moves its cursor')
  c!.send({ t: 'write', id: 'one', data: ':q!\r' })
  await sleep(200)
  c!.send({ t: 'close', id: 'one' })
  await sleep(500)
  await quit()
  for (const p of [place, home, '/tmp/lf-second']) rmSync(p, { recursive: true, force: true })
}, 300_000)
