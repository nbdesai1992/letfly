import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Live } from './kit'
import { Rig, sleep, until } from '../host/kit'

it('Claude Code in full-screen mode is redrawn exactly after the app restarts, with the mouse working', async () => {
  const c = new Live()
  await c.start('', 'full', 'CLAUDE_CODE_NO_FLICKER=1')
  await until('full screen', () => c.rig.info(c.id).alt, 10_000)
  const n = c.events.length
  await c.say('Reply with the numbers 1 to 80, one per line, nothing else')
  await c.wait('Stop', n)
  await sleep(1000)
  const before = c.screen()
  c.rig.hosts.disconnect()
  const b = new Rig({ dir: c.rig.dir, home: c.rig.home })
  await b.hosts.adopt()
  await b.watch(c.id)
  await sleep(300)
  c.rig = b
  const after = c.screen()
  const modes = (b.screens.get(c.id)! as any)._core.coreMouseService
  // Wheel up inside Claude's own view: older lines should come back, and no stray characters.
  for (let i = 0; i < 12; i++) b.type(c.id, '\x1b[<64;20;12M')
  await sleep(1200)
  const scrolled = c.screen()
  writeFileSync('/tmp/lf-full.txt', JSON.stringify({ same: before === after, encoding: modes.activeEncoding, protocol: modes.activeProtocol, moved: scrolled !== after, junk: scrolled.includes('<64;20') }))
  expect(after).toBe(before)
  expect(scrolled).not.toBe(after)
  await c.end()
}, 120_000)
