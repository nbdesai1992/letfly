import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { open, readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, normalize } from 'node:path'
import { Readable } from 'node:stream'
import { protocol, session } from 'electron'
import { BIG, gitLetters, kindOf, looksBinary, type Kind, type Letter } from '../core/files'
import { replaceFile } from './folders'

export interface Doc {
  kind: Kind
  /** Null when it is not text, or is shown some other way. */
  text: string | null
  size: number
  /** Changes when the file does, so a picture is drawn again. */
  stamp: string
  /** Too long for colors. Only its first part is here. */
  big: boolean
  /** Pictures and PDFs are drawn from the file itself. */
  drawn: boolean
}

const clean = (path: string): boolean => isAbsolute(path) && normalize(path) === path && !path.includes('\0')

export async function readDoc(path: string): Promise<Doc | null> {
  if (!clean(path)) return null
  const s = await stat(path).catch(() => null)
  if (!s?.isFile()) return null
  const kind = kindOf(path)
  const base = { kind, size: s.size, stamp: `${s.mtimeMs}-${s.size}` }
  if (kind === 'pdf' || (kind === 'image' && !path.toLowerCase().endsWith('.svg'))) return { ...base, text: null, big: false, drawn: true }
  const f = await open(path, 'r')
  try {
    const big = s.size > BIG
    const buf = Buffer.alloc(Math.min(s.size, BIG))
    let n = 0
    while (n < buf.length) {
      const { bytesRead } = await f.read(buf, n, buf.length - n, n)
      if (!bytesRead) break
      n += bytesRead
    }
    const bytes = buf.subarray(0, n)
    return looksBinary(bytes) ? { ...base, kind: 'code', text: null, big, drawn: false } : { ...base, text: bytes.toString('utf8'), big, drawn: kind === 'image' }
  } finally {
    await f.close()
  }
}

/** Save, unless the file has changed since it was read. Then it is left alone, and what is there now comes back. */
export async function saveDoc(path: string, text: string, base: string | null): Promise<{ saved: true } | { saved: false; disk: string | null }> {
  if (!clean(path)) throw new Error('That is not a file.')
  const disk = await readFile(path, 'utf8').catch(() => null)
  if (disk !== base && disk !== text) return { saved: false, disk }
  await replaceFile(path, text)
  return { saved: true }
}

// ------------------------------------------------------------------ git

const git = (dir: string, ...args: string[]): Promise<string | null> =>
  new Promise((ok) => {
    // Looking must never take git's lock from someone who is using it, or run anything a repository asks for.
    execFile('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, maxBuffer: 32 * 1024 * 1024, timeout: 8000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } }, (e, out) => ok(e ? null : out))
  })

/** Letters for every changed file under these folders, and which folders have no repository. */
export async function letters(roots: string[]): Promise<{ files: Record<string, Letter>; plain: string[] }> {
  const files: Record<string, Letter> = {}
  const plain: string[] = []
  await Promise.all(
    roots.map(async (root) => {
      const top = (await git(root, 'rev-parse', '--show-toplevel'))?.trim()
      if (!top) return void plain.push(root)
      const out = await git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.')
      if (out === null) return
      // git gives the real path. The folder may have been opened through a link.
      const real = await realpath(root).catch(() => root)
      for (const [p, letter] of gitLetters(out)) {
        const full = join(top, p)
        files[full.startsWith(`${real}/`) ? join(root, full.slice(real.length + 1)) : full] = letter
      }
    })
  )
  return { files, plain }
}

// ------------------------------------------------------------------ pictures, PDFs and web pages

export const SCHEME = 'lf'
/** Call before the app is ready. */
export const declareScheme = (): void => protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, stream: true } }])

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
}
/** A page may show its own pictures, fonts and styles. No scripts, no forms, nothing from anywhere else. */
const PAGE = `default-src 'none'; img-src ${SCHEME}: data:; style-src ${SCHEME}: 'unsafe-inline'; font-src ${SCHEME}: data:; media-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; sandbox`

/** Files the interface has asked to show, and the folders those pages may take pictures from. */
const shown = new Set<string>()
/** By the path they were opened with, and where that really is. */
const near = new Map<string, string>()
export async function allow(path: string, folder: string | null): Promise<void> {
  shown.add(path)
  if (folder) near.set(folder, await realpath(folder).catch(() => folder))
}

export function serveFiles(devServer: string | undefined): void {
  protocol.handle(SCHEME, async (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname)
    const type = TYPES[extname(path).toLowerCase()]
    const real = clean(path) ? await realpath(path).catch(() => null) : null
    const inside = real !== null && [...near].some(([d, at]) => path.startsWith(`${d}/`) && real.startsWith(`${at}/`))
    if (req.method !== 'GET' || !type || !real || !(shown.has(path) || inside)) return new Response(null, { status: 404 })
    const s = await stat(real).catch(() => null)
    if (!s?.isFile()) return new Response(null, { status: 404 })
    return new Response(Readable.toWeb(createReadStream(real)) as ReadableStream, {
      headers: { 'content-type': type, 'content-length': String(s.size), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...(type === 'application/pdf' ? {} : { 'content-security-policy': PAGE }) }
    })
  })
  // The app has no reason to go online from its own window, so nothing shown in it can either.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, done) => done({ cancel: !devServer || new URL(d.url).host !== new URL(devServer).host }))
  const copying = (what: string): boolean => what === 'clipboard-sanitized-write'
  session.defaultSession.setPermissionRequestHandler((_w, what, done) => done(copying(what)))
  session.defaultSession.setPermissionCheckHandler((_w, what) => copying(what))
}
