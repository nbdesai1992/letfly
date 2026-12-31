import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { App, expect, makeHome, test as base } from './kit'

const test = base.extend<{ app: App }>({
  app: async ({}, use) => {
    const home = makeHome()
    const app = new App(home, undefined, { LETFLY_TEST_PICK: join(home, 'code/blog') })
    app.save({ roots: [app.dir('importer'), app.dir('storefront')], open: [app.dir('importer')], side: 'ex' })
    await app.open({ width: 1440, height: 900 })
    await use(app)
    await app.end()
    expect(app.errors).toEqual([])
  }
})
const dir = (app: App, p: string) => app.page.locator(`[data-dir="${app.dir(p)}"]`)
const roots = (app: App) => app.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.fr.root')].map((r) => r.dataset.dir!.split('/').pop()))

test('7 folder to terminal, the main flow', async ({ app }) => {
  const { page } = app
  await expect(page.locator('[data-rail=ex]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#addf').click()
  await expect.poll(() => roots(app)).toEqual(['importer', 'storefront', 'blog'])
  await dir(app, 'blog').click({ button: 'right' })
  const items = await page.locator('#menu button').allTextContents()
  expect(items).toEqual(['Open in Integrated Terminal', 'New File…', 'New Folder…', 'Add Folder to Workspace…', 'Folder Settings…', 'Remove Folder from Workspace'])
  await page.locator('[data-m=term]').click()
  await expect(page.locator('.pane.focus .ph b')).toHaveText('blog')
  const id = (await app.desk()).split(' | ')[0]!
  // Ready to type, with nothing else to click.
  await page.waitForFunction((i) => (window as any).lf.get().terms[i].ready, id)
  await page.keyboard.type('pwd\n')
  await expect.poll(() => app.text(id)).toContain(app.dir('blog'))
})

test('7 the small terminal icon shows only when pointing, on every folder', async ({ app }) => {
  const { page } = app
  await page.locator(`[data-tog="${app.dir('storefront')}"]`).click()
  const notes = dir(app, 'storefront/notes')
  await expect(notes).toBeVisible()
  await expect(notes.locator('.ic')).toBeHidden()
  await notes.hover()
  await expect(notes.locator('.ic')).toBeVisible()
  await notes.locator('[data-term]').hover()
  await expect(page.locator('#tip')).toHaveText('Open in Integrated Terminal')
  await notes.locator('[data-term]').click()
  await expect(page.locator('.pane.focus .ph b')).toHaveText('notes in storefront')
})

test('8 four fit, and a fifth opens over the desk', async ({ app }) => {
  const { page } = app
  for (const p of ['importer', 'importer/tests', 'importer/importer', 'storefront']) {
    await dir(app, p).hover()
    const n = await page.locator('.row, .pane').count()
    await dir(app, p).locator('[data-term]').click()
    await expect.poll(() => page.locator('.row, .pane').count()).toBeGreaterThan(n)
  }
  await expect(page.locator('#stage .pane')).toHaveCount(4)
  await dir(app, 'importer').hover()
  await dir(app, 'importer').locator('[data-term]').click()
  await expect(page.locator('#peek .pane')).toHaveCount(1)
  await expect(page.locator('#stage .pane')).toHaveCount(4)
})

test('7 new folder and new file are typed in place', async ({ app }) => {
  const { page } = app
  await dir(app, 'importer').click({ button: 'right' })
  await page.locator('[data-m=nd]').click()
  await page.keyboard.type('scripts\n')
  await expect(dir(app, 'importer/scripts')).toBeVisible()
  await dir(app, 'importer/scripts').click({ button: 'right' })
  await page.locator('[data-m=nf]').click()
  await page.keyboard.type('deep/run me.py\n')
  await expect(page.locator(`[data-file="${app.dir('importer/scripts/deep/run me.py')}"]`)).toBeVisible()
  expect(existsSync(app.dir('importer/scripts/deep/run me.py'))).toBe(true)
  // A name that is taken says so, and nothing is replaced.
  await dir(app, 'importer').click({ button: 'right' })
  await page.locator('[data-m=nf]').click()
  await page.keyboard.type('PYPROJECT.toml\n')
  await expect(page.locator('.why')).toContainText('already exists')
  await page.keyboard.press('Escape')
  await expect(page.locator('#mkin')).toHaveCount(0)
})

test('keeps up with changes on disk, and with folders that vanish', async ({ app }) => {
  const { page } = app
  const file = (p: string) => page.locator(`[data-file="${app.dir(p)}"]`)
  await expect(file('importer/pyproject.toml')).toBeVisible()
  writeFileSync(app.dir('importer/from-outside.txt'), 'x')
  await expect(file('importer/from-outside.txt')).toBeVisible()
  rmSync(app.dir('importer/from-outside.txt'))
  await expect(file('importer/from-outside.txt')).toHaveCount(0)
  mkdirSync(app.dir('importer/.git'))
  mkdirSync(app.dir('importer/new-dir'))
  await expect(dir(app, 'importer/new-dir')).toBeVisible()
  await expect(dir(app, 'importer/.git')).toHaveCount(0)
  rmSync(app.dir('importer'), { recursive: true })
  await expect(page.locator('.why')).toContainText('cannot be read')
})

test('7 remove a folder, hide the panel, and bring it back', async ({ app }) => {
  const { page } = app
  await dir(app, 'storefront').click({ button: 'right' })
  await page.locator('[data-m=rm]').click()
  await expect.poll(() => roots(app)).toEqual(['importer'])
  expect(existsSync(app.dir('storefront/package.json'))).toBe(true)
  await page.locator('[data-rail=ex]').click()
  await expect(page.locator('#side')).toHaveCount(0)
  await page.keyboard.press('Meta+Shift+KeyE')
  await expect(page.locator('#ex')).toBeVisible()
})

test('10 lines drop from the center of their arrows, rows are 22 pixels, names line up', async ({ app }) => {
  const { page } = app
  for (const p of ['importer/importer', 'importer/tests', 'storefront', 'storefront/src', 'storefront/src/pages']) {
    await dir(app, p).locator('[data-tog]').click()
    await expect(dir(app, p).locator('[data-tog]')).toHaveAttribute('aria-expanded', 'true')
  }
  await expect(page.locator(`[data-file="${app.dir('storefront/src/pages/pricing.tsx')}"]`)).toBeVisible()
  const got = await page.evaluate(() => {
    const off = [...document.querySelectorAll('.kids')].map((k) => {
      const arrow = k.previousElementSibling!.querySelector('.tw')!.getBoundingClientRect()
      return k.getBoundingClientRect().left + parseFloat(getComputedStyle(k, '::before').left) + 0.5 - (arrow.left + 8.5)
    })
    const heights = new Set([...document.querySelectorAll('.fr, .f')].map((x) => x.getBoundingClientRect().height))
    const by: Record<string, Set<number>> = {}
    for (const x of document.querySelectorAll<HTMLElement>('.fr, .f')) (by[x.style.getPropertyValue('--l')] ??= new Set()).add(x.querySelector('.tw + span')!.getBoundingClientRect().left)
    return { off, heights: [...heights], names: Object.values(by).map((s) => s.size), levels: Object.keys(by).length }
  })
  expect(got.off.length).toBeGreaterThan(5)
  expect(got.off.every((x) => Math.abs(x) < 0.01)).toBe(true)
  expect(got.heights).toEqual([22])
  expect(got.levels).toBe(4)
  expect(got.names.every((n) => n === 1)).toBe(true)
  // The line of the selected folder is brighter than the rest.
  const lit = await page.evaluate(() => document.querySelectorAll('.kids.act').length)
  expect(lit).toBe(1)
})

test('a file can also be opened in its own app', async ({ app }) => {
  await app.page.locator(`[data-file="${app.dir('importer/pyproject.toml')}"]`).click({ button: 'right' })
  await expect(app.page.locator('#menu button')).toHaveText(['Open', 'Open Beside Terminals', 'Open in Its Own App', 'Open in Integrated Terminal'])
  await app.page.locator('[data-m=outside]').click()
  await expect.poll(() => app.electron.evaluate(() => (globalThis as any).letflyOpened)).toEqual([app.dir('importer/pyproject.toml')])
})

test('drawing from an empty start', async () => {
  const app = new App()
  await app.save({ side: 'ex' }).open({ width: 1440, height: 900 })
  await expect(app.page.locator('#ex')).toContainText('No folder is open yet')
  await expect(app.page.locator('.empty')).toContainText('Choose a folder you work in to begin')
  await app.end()
})
