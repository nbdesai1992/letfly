// Writes THIRD_PARTY_NOTICES from the packages that really go into the app. `--check` only says whether it is current.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const file = join(root, 'THIRD_PARTY_NOTICES')
const shipped = ['electron', 'node-pty', 'node-addon-api', '@xterm/xterm', '@xterm/headless', '@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-serialize', '@xterm/addon-unicode11', '@xterm/addon-web-links', '@xterm/addon-webgl', 'monaco-editor', 'marked', 'dompurify', '@vscode/diff', 'react', 'react-dom', 'scheduler']
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim() : null)
const line = '-'.repeat(78)

let out = `Letfly is made with the work of many other people. Thank you.

Everything below is part of the app, under the license printed with it. Chromium,
inside Electron, has a long list of its own, which is in the app at
Contents/Resources/licenses/LICENSES.chromium.html.

Letfly's terminal host also follows ideas from Visual Studio Code, which has kept
terminals alive through restarts for years: the heartbeat, starting a crashed host
again up to six times, and waiting a moment for a program's last words. The
Explorer is laid out the way its Explorer is. Visual Studio Code's source is
Copyright (c) 2015 - present Microsoft Corporation, under the same MIT license as
monaco-editor below.
`
for (const name of shipped) {
  const at = join(root, 'node_modules', name)
  const pkg = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'))
  // Two packages leave their license out. They are parts of xterm.js, which has it.
  const text = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].map((f) => read(join(at, f))).find(Boolean) ?? (name.startsWith('@xterm/') ? read(join(root, 'node_modules/@xterm/xterm/LICENSE')) : null)
  if (!text) throw new Error(`No license text for ${name}`)
  const license = name === 'dompurify' ? 'Apache-2.0, chosen from (MPL-2.0 OR Apache-2.0)' : pkg.license
  out += `\n${line}\n${name} ${pkg.version}\n${license}\n${line}\n\n${text}\n`
  const more = read(join(at, 'ThirdPartyNotices.txt'))
  if (more) out += `\n${name} includes, in its own words:\n\n${more}\n`
}
out = out.replace(/[ \t]+$/gm, '')
if (process.argv.includes('--check')) {
  if (read(file) !== out.trim()) {
    console.log('THIRD_PARTY_NOTICES is out of date. Run node scripts/notices.mjs')
    process.exit(1)
  }
  console.log(`${shipped.length} packages`)
} else writeFileSync(file, out)
