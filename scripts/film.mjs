// Turns what `npm run film` captured into the pictures the README shows. Needs ffmpeg.
import { execFileSync } from 'node:child_process'
import { copyFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const from = join(root, 'test-results/film')
const frames = readdirSync(from).filter((f) => /^f\d+-\d+\.png$/.test(f)).sort()
const at = (f) => Number(f.match(/-(\d+)\./)[1])
// Each frame stays for as long as it really did, a little faster than life.
const list = frames.map((f, i) => `file '${join(from, f)}'\nduration ${((i + 1 < frames.length ? at(frames[i + 1]) - at(f) : 1500) / 1000 / 1.15).toFixed(3)}`).join('\n')
writeFileSync(join(from, 'list.txt'), `${list}\nfile '${join(from, frames.at(-1))}'\n`)
const gif = join(root, 'docs/letfly.gif')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(from, 'list.txt'), '-filter_complex', 'fps=10,scale=1040:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', gif], { stdio: 'inherit' })
for (const n of ['desk', 'trace', 'file', 'day']) {
  copyFileSync(join(from, `${n}.png`), join(root, `docs/${n}.png`))
  execFileSync('/usr/bin/sips', ['-Z', '2000', join(root, `docs/${n}.png`)], { stdio: 'ignore' })
}
console.log(`${frames.length} frames, ${(statSync(gif).size / 1e6).toFixed(1)} MB`)
