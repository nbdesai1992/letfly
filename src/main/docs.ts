import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, normalize } from 'node:path'
import { Readable } from 'node:stream'
import { protocol, session } from 'electron'
import { BIG, decode, kindOf, looksBinary, type Kind } from '../core/files'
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
  /** Not UTF-8. Its letters are a best guess, so it can be read and not edited. */
  odd: boolean
  /** Which version of the file this is. Empty for one that cannot be edited. */
  tag: string
}

const clean = (path: string): boolean => isAbsolute(path) && normalize(path) === path && !path.includes('\0')

const tagOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('base64')

export async function readDoc(path: string): Promise<Doc | null> {
  if (!clean(path)) return null
  const s = await stat(path).catch(() => null)
  if (!s?.isFile()) return null
  const kind = kindOf(path)
  const base = { kind, size: s.size, stamp: `${s.mtimeMs}-${s.size}`, tag: '', odd: false }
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
    if (looksBinary(bytes)) return { ...base, kind: 'code', text: null, big, drawn: false }
    // A long file can be cut in the middle of a character. That does not make it another encoding.
    if (big) return { ...base, text: bytes.toString('utf8'), big, drawn: kind === 'image' }
    const { text, odd } = decode(bytes)
    return { ...base, text, odd, tag: tagOf(bytes), big, drawn: kind === 'image' }
  } finally {
    await f.close()
  }
}

/**
 * Save, unless the file is no longer the one that was read. `tag` says which that was, and null
 * that there was none. If it has changed, it is left alone, and what is there now comes back.
 */
export async function saveDoc(path: string, text: string, tag: string | null): Promise<{ saved: boolean; doc: Doc | null }> {
  if (!clean(path)) throw new Error('That is not a file.')
  const disk = await readFile(path).catch(() => null)
  const bytes = Buffer.concat([disk && decode(disk).bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(text, 'utf8')])
  if ((disk && tagOf(disk)) !== tag && !disk?.equals(bytes)) return { saved: false, doc: await readDoc(path) }
  await replaceFile(path, bytes)
  return { saved: true, doc: await readDoc(path) }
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
      headers: { 'content-type': type, 'content-length': String(s.size), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'x-dns-prefetch-control': 'off', ...(type === 'application/pdf' ? {} : { 'content-security-policy': PAGE }) }
    })
  })
  // The app has no reason to go online from its own window, so nothing shown in it can either.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, done) => done({ cancel: !devServer || new URL(d.url).host !== new URL(devServer).host }))
  // Hints such as preconnect are not requests, and would get past that. This leads them nowhere.
  void session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9' })
  const copying = (what: string): boolean => what === 'clipboard-sanitized-write'
  session.defaultSession.setPermissionRequestHandler((_w, what, done) => done(copying(what)))
  session.defaultSession.setPermissionCheckHandler((_w, what) => copying(what))
}
