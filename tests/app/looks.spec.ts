import { mkdirSync } from 'node:fs'
import { expect, test } from './kit'

/** Pictures to compare with the mockup by eye, and the layout rules that can be measured. */
for (const [w, h] of [[1440, 900], [1100, 720]] as const)
  test(`fits at ${w} by ${h}`, async ({ app }) => {
    mkdirSync('test-results/looks', { recursive: true })
    app.save({ roots: [app.dir('importer'), app.dir('storefront')], open: [app.dir('importer'), app.dir('importer/importer'), app.dir('storefront')] })
    await app.open({ width: w, height: h })
    const ids = [await app.shell(app.dir('storefront')), await app.shell(app.dir('importer')), await app.shell(app.dir('importer/tests')), await app.shell(app.dir('blog'))]
    await app.run(ids[0]!, 'sleep 99')
    await app.run(ids[1]!, 'ls -la')
    await app.shell(app.home)
    await app.page.locator('[data-act=close]').click()
    await app.page.waitForTimeout(300)
    await app.page.screenshot({ path: `test-results/looks/desk-${w}.png` })
    /** Anything wider than the box it sits in. */
    const wide = () => app.page.evaluate(() => [document.documentElement, ...document.querySelectorAll<HTMLElement>('.ph, .row, .bar')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className} ${e.dataset.id ?? ''} ${e.scrollWidth}>${e.clientWidth} ${e.textContent?.slice(0, 80)}`))
    expect(await wide()).toEqual([])
    await app.page.locator('[data-rail=ex]').click()
    await app.page.locator(`[data-dir="${app.dir('importer')}"]`).click({ button: 'right' })
    await app.page.waitForTimeout(150)
    await app.page.screenshot({ path: `test-results/looks/explorer-${w}.png` })
    expect(await wide()).toEqual([])
    await app.page.keyboard.press('Escape')
    await app.page.keyboard.press('Meta+KeyN')
    await app.page.waitForTimeout(150)
    await app.page.screenshot({ path: `test-results/looks/new-${w}.png` })
    const min = await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getMinimumSize())
    expect(min).toEqual([1100, 720])
  })
