// Draws the icon at every size a Mac wants, from one SVG. `node scripts/icon.mjs [name]`, or `all` for a look at each.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
if (!process.versions.electron) {
  const { default: electron } = await import('electron')
  execFileSync(electron, [import.meta.filename, ...process.argv.slice(2)], { stdio: 'inherit' })
} else {
  const { app, BrowserWindow } = await import('electron')
  app.dock?.hide()
  // Not awaited here: Electron is only ready once this file has finished loading.
  void app.whenReady().then(() => main(app, BrowserWindow)).catch((e) => (console.error(e), app.exit(1)))
}

async function main(app, BrowserWindow) {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, webPreferences: { offscreen: { deviceScaleFactor: 1 } } })
  const draw = async (name, size) => {
    const svg = readFileSync(join(root, `build-assets/icons/${name}.svg`), 'utf8').replace(/width="1024" height="1024"/, `width="${size}" height="${size}"`)
    await win.loadURL(`data:text/html;base64,${Buffer.from(`<style>*{margin:0}html{background:transparent}svg{display:block}</style>${svg}`).toString('base64')}`)
    await new Promise((r) => setTimeout(r, 120))
    return (await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })).toPNG()
  }
  const name = process.argv.at(-1)
  if (name === 'all') {
    mkdirSync(join(root, 'test-results/icons'), { recursive: true })
    for (const n of ['prompt', 'bow', 'desk']) for (const s of [512, 64, 32, 16]) writeFileSync(join(root, `test-results/icons/${n}-${s}.png`), await draw(n, s))
  } else {
    const set = join(mkdtempSync(join(tmpdir(), 'icon-')), 'icon.iconset')
    mkdirSync(set)
    for (const s of [16, 32, 128, 256, 512]) for (const x of [1, 2]) writeFileSync(join(set, `icon_${s}x${s}${x === 2 ? '@2x' : ''}.png`), await draw(name, s * x))
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', join(root, 'build-assets/icon.icns'), set])
    writeFileSync(join(root, 'build-assets/icon.png'), await draw(name, 512))
    rmSync(join(set, '..'), { recursive: true })
    console.log(`Drew ${name}`)
  }
  app.exit(0)
}
