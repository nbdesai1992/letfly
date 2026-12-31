// Puts the packaged app in /Applications. The old one is moved aside whole, never written over,
// because macOS stops a program whose files change underneath it.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const from = resolve(import.meta.dirname, '../dist/mac-arm64/Letfly.app')
const to = '/Applications/Letfly.app'
const id = (app) => (existsSync(app) ? execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim() : null)
if (!existsSync(from)) throw new Error('Run npm run package first')
const was = id(to)
if (was && was !== id(from)) throw new Error(`${to} is a different app (${was}). Nothing was changed.`)
const next = `/Applications/.Letfly.${process.pid}.app`
const old = `/Applications/.Letfly.old.${process.pid}.app`
execFileSync('/bin/cp', ['-Rc', from, next])
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
if (was) renameSync(to, old)
renameSync(next, to)
rmSync(old, { recursive: true, force: true })
const v = JSON.parse(readFileSync(join(to, 'Contents/Resources/app/package.json'), 'utf8')).version
const open = execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' }).split('\n').some((l) => l.startsWith(`${to}/Contents/MacOS/`))
console.log(`Letfly ${v} is in Applications.${open ? ' It is open now. Quit and reopen it to get the new version. Terminals keep running.' : ''}`)
