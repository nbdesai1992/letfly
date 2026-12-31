import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './kit'

test('settings take effect, and are kept', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  await app.page.keyboard.press('Meta+Comma')
  await app.page.locator('#s-font').fill('16')
  await app.page.locator('#s-shell').selectOption('/bin/bash')
  await app.page.locator('#sheet .hi').click()
  const id = await app.shell(app.home)
  await app.run(id, 'echo "shell is $0"; echo v$BASH_VERSION')
  await expect.poll(() => app.text(id)).toMatch(/\nv3\.|\nv5\./)
  expect(await app.page.evaluate((i) => (window as any).lf.views.get(i).term.options.fontSize, id)).toBe(16)
  await app.page.waitForTimeout(300)
  expect(JSON.parse(readFileSync(join(app.data, 'state.json'), 'utf8')).settings).toEqual({ fontSize: 16, shell: '/bin/bash', optionIsMeta: true, notify: true, badge: true, record: true, updates: true })
})

test('the menu does what the keys do', async ({ app }) => {
  await app.open({ width: 1440, height: 900 })
  const a = await app.shell(app.dir('blog'))
  const labels = await app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((m) => [m.label, m.submenu!.items.filter((i) => i.type !== 'separator').map((i) => `${i.label}${i.accelerator ? ` ${i.accelerator}` : ''}`)]))
  // Nothing from a later phase, and no way to lose terminals by accident.
  expect(JSON.stringify(labels)).not.toMatch(/Reload|Environment|Day/)
  const click = (label: string) => app.electron.evaluate(({ Menu }, l) => {
    for (const m of Menu.getApplicationMenu()!.items) for (const i of m.submenu!.items) if (i.label === l) return void i.click()
    throw new Error(`no menu item called ${l}`)
  }, label)
  await click('Split')
  await expect.poll(async () => (await app.desk()).split(' | ').length).toBe(2)
  await click('Send to Background')
  await expect.poll(() => app.desk()).toBe(a)
  await click('Settings…')
  await expect(app.page.locator('#sheet h2')).toHaveText('Settings')
})
