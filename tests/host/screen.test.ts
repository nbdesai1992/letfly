import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Rig, sleep, until } from './kit'

let rig: Rig
beforeAll(() => void (rig = new Rig()))
afterAll(() => rig.end())

/** Ask a question the way a program would, and print whatever comes back. */
const ASK = `import sys,tty,termios,select,os
fd=sys.stdin.fileno();old=termios.tcgetattr(fd);tty.setraw(fd)
os.write(1,sys.argv[1].encode().decode('unicode_escape').encode('latin1'))
got=b''
while select.select([fd],[],[],0.5)[0]: got+=os.read(fd,100)
termios.tcsetattr(fd,termios.TCSADRAIN,old)
open(sys.argv[2],'w').write(repr(got))
`

describe('answers to programs’ questions', () => {
  for (const open of [false, true])
    it(`come exactly once, with ${open ? 'a' : 'no'} window open`, async () => {
      const id = await rig.open()
      if (open) await rig.watch(id)
      const py = join(rig.dir, `ask-${id}.py`)
      writeFileSync(py, ASK)
      const ask = async (q: string): Promise<string> => {
        const out = join(rig.dir, `ans-${id}`)
        await rig.run(id, `python3 ${py} '${q}' ${out}`)
        return (await import('node:fs')).readFileSync(out, 'utf8')
      }
      expect(await ask('\\x1b[c')).toMatch(/^b'\\x1b\[\?[\d;]+c'$/)
      expect(await ask('\\x1b[6n')).toMatch(/^b'\\x1b\[\d+;\d+R'$/)
      expect(await ask('\\x1b]11;?\\x07')).toBe(String.raw`b'\x1b]11;rgb:1616/1616/1414\x1b\\'`)
    })
})

describe('coming back to a terminal', () => {
  const same = async (id: string): Promise<void> => {
    await sleep(150)
    const before = rig.screens.get(id)!
    const read = (t: typeof before) => {
      const b = t.buffer.active
      return {
        lines: Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true)),
        x: b.cursorX, y: b.cursorY, type: b.type, modes: { ...t.modes }
      }
    }
    const was = read(before)
    const now = await rig.watch(id)
    await sleep(100)
    expect(read(now)).toEqual(was)
  }

  it('redraws scrollback, colors and accents exactly', async () => {
    const id = await rig.open()
    await rig.watch(id)
    await rig.run(id, `for i in {1..300}; do printf '\\e[3%dmline %d é 日本語 🎯\\e[0m\\n' $((i%8)) $i; done`)
    await same(id)
    expect(rig.text(id)).toContain('line 300 é 日本語 🎯')
  })

  it('redraws vim, with the mouse still working', async () => {
    const id = await rig.open()
    await rig.watch(id)
    writeFileSync(join(rig.dir, 'poem.txt'), Array.from({ length: 80 }, (_, i) => `verse ${i + 1}`).join('\n'))
    rig.type(id, `vim -u NONE -c 'set mouse=a ttymouse=sgr nocp' ${rig.dir}/poem.txt\r`)
    await until('vim', () => rig.info(id).alt && rig.text(id).includes('verse 1'))
    await same(id)
    const t = rig.screens.get(id)!
    // The one mode the serializer forgets. Without it clicks arrive as garbage.
    expect((t as unknown as { _core: { coreMouseService: { activeEncoding: string } } })._core.coreMouseService.activeEncoding).toBe('SGR')
    rig.type(id, '\x1b[<0;3;7M\x1b[<0;3;7m')
    await until('the click to move the cursor', () => rig.screens.get(id)!.buffer.active.cursorY === 6)
    rig.type(id, ':q!\r')
    await until('vim to end', () => !rig.info(id).alt)
  })
})
