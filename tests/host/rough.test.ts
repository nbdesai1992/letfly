import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Rig, sleep, until } from './kit'

/** The rough situations an independent review said would break us. */
let rig: Rig
beforeEach(() => void (rig = new Rig()))
afterEach(() => rig.end())

describe('a flood on screen', () => {
  it('does not hold up a new terminal, or one being brought forward', async () => {
    const other = await rig.open()
    const loud = await rig.open()
    await rig.watch(loud)
    rig.type(loud, 'yes\r')
    await sleep(700)
    const t0 = performance.now()
    await rig.open()
    await rig.watch(other)
    expect(performance.now() - t0).toBeLessThan(2500)
    rig.type(loud, '\x03')
  })
})

describe('bringing a flooding terminal forward', () => {
  it('shows it promptly', async () => {
    const id = await rig.open()
    rig.type(id, 'yes\r')
    await sleep(500)
    const t0 = performance.now()
    await rig.watch(id)
    expect(performance.now() - t0).toBeLessThan(1500)
    rig.type(id, '\x03')
  })

  it('does not freeze the program when you look away at once', async () => {
    const id = await rig.open()
    const file = join(rig.home, 'count')
    rig.type(id, `python3 -c "
import sys,time
i=0
while True:
  sys.stdout.write('x'*9999+'\\n'); i+=1
  if i%50==0: open('${file}','w').write(str(i))"\r`)
    await until('it to start', () => existsSync(file))
    const host = rig.hosts.of(id)!
    for (let i = 0; i < 5; i++) {
      host.send({ t: 'attach', id })
      host.send({ t: 'detach', id })
      await sleep(30)
    }
    await sleep(400)
    const a = Number(readFileSync(file, 'utf8'))
    await sleep(800)
    // Well past the point where an unread megabyte would have stopped it.
    expect(Number(readFileSync(file, 'utf8')) - a).toBeGreaterThan(300)
    rig.type(id, '\x03')
  })
})

describe('trouble in one terminal', () => {
  it('never disconnects the others', async () => {
    const id = await rig.open()
    const c = rig.hosts.of(id)!
    c.send({ t: 'write', id, data: 5 } as never)
    c.send({ t: 'resize', id, cols: 'wide', rows: {} } as never)
    c.send({ t: 'nonsense' } as never)
    expect((await rig.run(id, 'echo still here')).code).toBe(0)
    expect(rig.hosts.of(id)).toBe(c)
  })

  it('and a huge, colorful history still fits through', async () => {
    const id = await rig.open({ cols: 200, rows: 40 })
    await rig.run(id, `python3 -c "
import sys
for y in range(9000):
  sys.stdout.write(''.join('\\033[38;2;%d;%d;%d;48;2;%d;%d;%dmx'%(x,y%256,(x+y)%256,y%256,x,200) for x in range(199))+'\\033[0m\\n')"`, 60_000)
    const c = rig.hosts.of(id)!
    await rig.watch(id)
    expect(rig.hosts.of(id)).toBe(c)
    await until('it to be drawn', () => rig.text(id).length > 5000)
  }, 90_000)
})

describe('the first message', () => {
  const long = `Fix "this" and 'that' \\ $HOME \`date\`\n${'a long line of words '.repeat(170)}\nthe end é`
  for (const shell of ['/bin/zsh', '/bin/bash', '/usr/local/bin/fish'])
    it.skipIf(!existsSync(shell))(`arrives whole in ${shell}, however long`, async () => {
      const dir = join(rig.home, '.local/bin')
      mkdirSync(dir, { recursive: true })
      const out = join(rig.home, `said-${shell.split('/').pop()}`)
      writeFileSync(join(dir, 'claude'), `#!/bin/sh\nfor a; do :; done\nprintf %s "$a" > "$OUT"\n`, { mode: 0o755 })
      for (const f of ['.zshrc', '.bash_profile']) writeFileSync(join(rig.home, f), `export PATH="$HOME/.local/bin:$PATH" OUT="${out}"\n`)
      mkdirSync(join(rig.home, '.config/fish'), { recursive: true })
      writeFileSync(join(rig.home, '.config/fish/config.fish'), `set -gx PATH $HOME/.local/bin $PATH\nset -gx OUT ${out}\n`)
      await rig.open({ shell, cwd: rig.home, claude: long })
      await until('claude to run', () => existsSync(out) && statSync(out).size > 0, 8000)
      expect(readFileSync(out, 'utf8')).toBe(long)
    })
})

describe('text kept for after a reboot', () => {
  it('never puts a new shell in the state of an old program', async () => {
    const id = await rig.open()
    await rig.run(id, 'echo keep-this-line')
    rig.type(id, `printf '\\033[?1049h\\033[?1000h\\033[?1006h\\033[?1004h\\033[?25l\\033[?2004hins''ide'; sleep 30\r`)
    await sleep(600)
    const host = rig.hosts.of(id)!
    await rig.watch(id)
    rig.hosts.disconnect()
    const file = join(rig.dir, 'screens', `${id}.txt`)
    await until('it to be saved', () => existsSync(file) && readFileSync(file, 'utf8').includes('keep-this-line'))
    const saved = readFileSync(file, 'utf8')
    // oxlint-disable-next-line no-control-regex
    expect(saved).not.toMatch(/\x1b\[\?\d+[hl]/)
    expect(saved).not.toContain('inside')
    await rig.hosts.adopt()
    expect(host).toBeTruthy()
  })
})

describe('marks', () => {
  it('that are not signed are ignored once ours have been seen', async () => {
    const id = await rig.open()
    rig.type(id, `printf '\\033]133;D;0\\007\\033]133;A\\007\\033]7;file:///etc\\007'; sleep 3\r`)
    await until('it to run', () => rig.info(id).running?.startsWith('printf'))
    await sleep(500)
    expect(rig.info(id).running).toContain('sleep 3')
    expect(rig.info(id).cwd).not.toBe('/etc')
    rig.type(id, '\x03')
  })
})

describe('a program that asks and leaves', () => {
  it('causes no trouble', async () => {
    const id = await rig.open()
    rig.type(id, `exec sh -c "printf '\\\\033[c\\\\033[6n\\\\033]11;?\\\\007'"\r`)
    await until('it to go', () => rig.exits.has(id))
    const other = await rig.open()
    expect((await rig.run(other, 'true')).code).toBe(0)
  })
})
