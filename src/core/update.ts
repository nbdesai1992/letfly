import { verify } from 'node:crypto'

/**
 * A release is some files and one signed list of them. The list is what we trust: it names each file,
 * its version and its checksum, so a changed list, a changed file or a file put under another name all fail.
 */

/** Releases are signed with the other half of this key. `install.sh` has the same one. */
export const KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEhAPEF5NtQ03WPsLVKbjBWtp3OG2Q
KrF9FzfiRnjhgd7DsKvsHdaAnkNEwJQfAoxVHx7L/UhATwKP7JQOb+drag==
-----END PUBLIC KEY-----
`
export const LIST = 'SHA256SUMS'

export type Arch = 'arm64' | 'x64'
export interface Release {
  version: string
  files: Partial<Record<Arch, { name: string; sha256: string }>>
}

const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const LINE = /^([0-9a-f]{64}) [ *](Letfly-(\d[\d.]*)-mac-(arm64|x64)\.zip)$/

/** Whether `a` came after `b`. Anything that is not a plain version is never newer. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)]
  if (!x || !y) return false
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(x[i]) > Number(y[i])
  return false
}

export function signed(list: Uint8Array, signature: Uint8Array, key = KEY): boolean {
  try {
    return verify('sha256', list, key, signature)
  } catch {
    return false
  }
}

/** Read a list that has passed `signed`. Every line has to make sense and be of one version, or none of it counts. */
export function readRelease(text: string): Release | null {
  const files: Release['files'] = {}
  let version = ''
  for (const line of text.split('\n')) {
    if (!line) continue
    const m = LINE.exec(line)
    if (!m || !VERSION.test(m[3]!) || (version && version !== m[3]) || files[m[4] as Arch]) return null
    version = m[3]!
    files[m[4] as Arch] = { name: m[2]!, sha256: m[1]! }
  }
  return version ? { version, files } : null
}

/** Where an update is. It only ever goes forward from `ready` when someone chooses to restart. */
export type Update =
  | { at: 'none' }
  | { at: 'looking' }
  | { at: 'fetching'; version: string; part: number }
  | { at: 'ready'; version: string }
  | { at: 'failed'; why: string }

export type Step = 'fetch' | 'wait' | 'nothing'
/** What to do about a release: fetch it, wait for a restart, or nothing. */
export function nextStep(have: string, found: Release | null, arch: Arch, staged: string | null): Step {
  if (!found || !isNewer(found.version, have) || !found.files[arch]) return 'nothing'
  return staged === found.version ? 'wait' : 'fetch'
}
