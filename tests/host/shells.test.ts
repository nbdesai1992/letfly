import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Rig, makeHome, until } from './kit'

/**
 * Every shell must load the person's own files, keep their history where it
 * belongs, find our `claude` first, and report its folder and commands.
 */
const fish = ['/usr/local/bin/fish', '/opt/homebrew/bin/fish'].find(existsSync)
const shells: [string, string | undefined][] = [
  ['zsh', '/bin/zsh'],
  ['bash', '/bin/bash'],
  ['fish', fish]
]

for (const [name, shell] of shells) {
  describe.skipIf(!shell)(name, () => {
    const home = makeHome()
    let rig: Rig
    let id: string
    beforeAll(async () => {
      rig = new Rig({ home })
      id = await rig.open({ shell, cwd: home })
      await rig.watch(id)
    })
    afterAll(() => rig.end())

    const says = async (cmd: string): Promise<string> => {
      await rig.run(id, `${cmd} > ${home}/out.txt 2>&1`)
      return readFileSync(join(home, 'out.txt'), 'utf8').trim()
    }

    it('loads the person’s own files', async () => {
      expect(await says('echo $MINE')).toBe('loaded')
    })

    it('puts our folder first, even though their files put another there', async () => {
      const first = (await says('printenv PATH')).split(':')[0]
      expect(first).toMatch(/resources\/bin$/)
    })

    it('leaves nothing of Electron’s behind, and only what the claude command needs of ours', async () => {
      const names = (await says('env')).split('\n').map((l) => l.split('=')[0]!)
      expect(names.filter((n) => /^(ELECTRON|CLAUDE|ZDOTDIR|VITEST)/.test(n))).toEqual([])
      expect(names.filter((n) => n.startsWith('LETFLY_')).sort()).toEqual(['LETFLY_BIN', 'LETFLY_CLAUDE', 'LETFLY_EVENTS', 'LETFLY_KEY', 'LETFLY_TERM'])
    })

    it('uses a UTF-8 language', async () => {
      expect(await says('printenv LANG')).toMatch(/UTF-8/i)
    })

    it('follows cd, including awkward names', async () => {
      const to = join(home, 'work; one', 'ünï code')
      await rig.run(id, `cd '${to}'`)
      await until('the folder', () => rig.info(id).cwd === to || rig.info(id).cwd.normalize() === to.normalize())
      await rig.run(id, `cd '${home}'`)
      await until('home again', () => rig.info(id).cwd === home)
    })

    it('reports each command and how it ended', async () => {
      expect(await rig.run(id, 'true')).toEqual({ code: 0, text: 'true' })
      expect(await rig.run(id, 'false')).toEqual({ code: 1, text: 'false' })
      expect((await rig.run(id, 'echo "a;b\\\\c" # done')).text).toContain('a;b')
    })

    it('counts a command once when it is announced twice, and ends it at the next prompt', async () => {
      const before = (await rig.hosts.of(id)!.commands(id)).length
      await rig.run(id, `printf '\\033]133;C\\007\\033]133;C\\007'`)
      await rig.run(id, 'true')
      const list = await rig.hosts.of(id)!.commands(id)
      expect(list).toHaveLength(before + 2)
      expect(list.every((c) => c.ms !== null)).toBe(true)
    })

    it('shows what is running, then that it stopped', async () => {
      rig.type(id, 'sleep 0.6\r')
      await until('running', () => rig.info(id).running === 'sleep 0.6')
      await until('idle', () => rig.info(id).running === null)
    })

    it('ignores a forged folder printed by a program', async () => {
      await rig.run(id, `printf '\\033]633;P;Cwd=/etc;guess\\007'`)
      expect(rig.info(id).cwd).toBe(home)
    })
  })
}

describe('history', () => {
  it('lands in the person’s own zsh history file, not ours', async () => {
    const home = makeHome()
    const rig = new Rig({ home })
    const id = await rig.open({ shell: '/bin/zsh', cwd: home })
    await rig.run(id, 'echo remember-this-line')
    await until('the history file', () => existsSync(join(home, '.zsh_history')) && readFileSync(join(home, '.zsh_history'), 'utf8').includes('remember-this-line'))
    await rig.end()
  })
})

describe('starting a command', () => {
  it('types it only once the shell is ready', async () => {
    const home = makeHome()
    const rig = new Rig({ home })
    const id = await rig.open({ shell: '/bin/zsh', cwd: home, launch: 'echo first-words' })
    const list = await until('the command', async () => {
      const l = await rig.hosts.of(id)!.commands(id)
      return l[0]?.ms != null ? l : null
    })
    expect(list[0]!.text).toBe('echo first-words')
    await rig.end()
  })
})
