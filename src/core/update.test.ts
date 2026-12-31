import { createSign, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { inWords } from './say'
import { isNewer, KEY, nextStep, readRelease, signed, type Release } from './update'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = publicKey.export({ type: 'spki', format: 'pem' }) as string
const sign = (text: string): Buffer => createSign('sha256').update(text).sign(privateKey)
const [A, B] = ['a'.repeat(64), 'b'.repeat(64)]
const list = `${A}  Letfly-0.2.0-mac-arm64.zip\n${B}  Letfly-0.2.0-mac-x64.zip\n`

describe('which version is newer', () => {
  it('compares numbers, not letters', () => {
    for (const [a, b] of [['0.2.0', '0.1.0'], ['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['0.1.10', '0.1.9']] as const) {
      expect(isNewer(a, b)).toBe(true)
      expect(isNewer(b, a)).toBe(false)
    }
    expect(isNewer('0.1.0', '0.1.0')).toBe(false)
  })
  it('never offers something that is not a plain version', () => {
    for (const odd of ['', 'v2.0.0', '2', '2.0', '2.0.0-beta', '02.0.0', '2.0.0.1', '9'.repeat(400) + '.0.0', '../2.0.0']) {
      expect(isNewer(odd, '0.1.0')).toBe(false)
      expect(isNewer('9.0.0', odd)).toBe(false)
    }
  })
})

describe('the signature', () => {
  it('passes only for exactly what was signed, with our key', () => {
    const [text, sig] = [Buffer.from(list), sign(list)]
    expect(signed(text, sig, pub)).toBe(true)
    expect(signed(Buffer.from(list.replace(A, B)), sig, pub)).toBe(false)
    expect(signed(Buffer.from(`${list}\n`), sig, pub)).toBe(false)
    expect(signed(text, sig, KEY)).toBe(false)
    const bent = Buffer.from(sig)
    bent[bent.length - 1]! ^= 1
    for (const bad of [bent, sig.subarray(0, 20), Buffer.alloc(0), Buffer.from('not a signature')]) expect(signed(text, bad, pub)).toBe(false)
    expect(signed(text, sig, 'not a key')).toBe(false)
  })
  it('uses the same key in the app and in the install script', () => {
    const script = readFileSync(new URL('../../install.sh', import.meta.url), 'utf8')
    expect(script).toContain(KEY.trim())
    expect(script.match(/BEGIN PUBLIC KEY/g)).toHaveLength(1)
  })
})

describe('the list of a release', () => {
  it('names one version, for each kind of Mac', () => {
    expect(readRelease(list)).toEqual({ version: '0.2.0', files: { arm64: { name: 'Letfly-0.2.0-mac-arm64.zip', sha256: A }, x64: { name: 'Letfly-0.2.0-mac-x64.zip', sha256: B } } })
    expect(readRelease(`${A} *Letfly-0.2.0-mac-x64.zip`)!.files.arm64).toBeUndefined()
  })
  it('is refused whole when any of it is odd', () => {
    for (const bad of ['', '\n', 'hello', `${list}${A}  Letfly-0.3.0-mac-x64.zip`, `${list}${A}  Letfly-0.2.0-mac-x64.zip`, `${A}  ../Letfly-0.2.0-mac-x64.zip`, `${A}  Letfly-0.2-mac-x64.zip`, `${A.toUpperCase()}  Letfly-0.2.0-mac-x64.zip`, `${A.slice(1)}  Letfly-0.2.0-mac-x64.zip`, `${A}  Letfly-0.2.0-mac-ppc.zip`, `${A}  Letfly-0.2.0-mac-x64.zip `]) expect(readRelease(bad)).toBeNull()
  })
})

describe('the steps of an update', () => {
  const r = readRelease(list)!
  it('fetch something newer once, then wait', () => {
    expect(nextStep('0.1.0', r, 'arm64', null)).toBe('fetch')
    expect(nextStep('0.1.0', r, 'arm64', '0.1.5')).toBe('fetch')
    expect(nextStep('0.1.0', r, 'arm64', '0.2.0')).toBe('wait')
  })
  it('do nothing for the same version, an older one, or a Mac it was not made for', () => {
    expect(nextStep('0.2.0', r, 'arm64', null)).toBe('nothing')
    expect(nextStep('0.3.0', r, 'arm64', '0.2.0')).toBe('nothing')
    expect(nextStep('0.1.0', null, 'arm64', null)).toBe('nothing')
    expect(nextStep('0.1.0', { version: '0.2.0', files: { x64: r.files.x64! } } satisfies Release, 'arm64', null)).toBe('nothing')
  })
  it('are told in plain words', () => {
    expect([{ at: 'none' }, { at: 'looking' }, { at: 'fetching', version: '0.2.0', part: 0.456 }, { at: 'ready', version: '0.2.0' }, { at: 'failed', why: 'No.' }].map((u) => inWords(u as never, '0.1.0'))).toEqual(['You have the newest version, 0.1.0.', 'Looking for a newer version.', 'Getting Letfly 0.2.0. 45% so far.', 'Letfly 0.2.0 is ready. Your terminals keep running while it restarts.', 'No.'])
  })
})
