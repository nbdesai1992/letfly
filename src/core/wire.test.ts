import { describe, expect, it } from 'vitest'
import { canSpeak, frameData, frameJson, FrameReader, MAX_FRAME, type ToHost } from './protocol'
import { parse133, parse633, parse7, unescapeMark } from './shellmarks'

const cat = (...xs: Uint8Array[]): Uint8Array => Uint8Array.from(xs.flatMap((x) => [...x]))

describe('messages between the app and the host', () => {
  const msg: ToHost = { t: 'write', id: 'a', data: 'é🎯\u0000' }
  const bytes = Uint8Array.from([0, 255, 27, 10])
  it('arrive whole however the stream is cut', () => {
    const all = cat(frameJson(msg), frameData('t1', bytes), frameJson({ t: 'retire' }))
    for (const size of [1, 2, 3, 7, all.length]) {
      const r = new FrameReader<ToHost>()
      const got = []
      for (let i = 0; i < all.length; i += size) got.push(...r.push(all.subarray(i, i + size)))
      expect(got).toEqual([{ kind: 'json', msg }, { kind: 'data', id: 't1', bytes }, { kind: 'json', msg: { t: 'retire' } }])
    }
  })
  it('refuse nonsense instead of trusting it', () => {
    const bad = (n: number, ...rest: number[]) => { const b = new Uint8Array(4 + rest.length); new DataView(b.buffer).setUint32(0, n); b.set(rest, 4); return b }
    expect(() => new FrameReader().push(bad(MAX_FRAME + 1))).toThrow('length')
    expect(() => new FrameReader().push(bad(0))).toThrow('length')
    expect(() => new FrameReader().push(bad(1, 9))).toThrow('kind')
    expect(() => new FrameReader().push(bad(2, 1, 50))).toThrow('short')
    expect(() => frameData('x'.repeat(300), bytes)).toThrow('too long')
  })
  it('work with an older host, but not a newer or broken one', () => {
    expect(canSpeak(3, 1)).toBe(true)
    expect(canSpeak(3, 3)).toBe(true)
    expect(canSpeak(1, 2)).toBe(false)
    expect(canSpeak(3, 1, 2)).toBe(false)
    expect(canSpeak(1, NaN)).toBe(false)
  })
})

describe('what shells report', () => {
  it('reads prompts, starts and results', () => {
    expect(parse133('A')).toEqual({ kind: 'prompt' })
    expect(parse133('C')).toEqual({ kind: 'started' })
    expect(parse133('D;127')).toEqual({ kind: 'finished', code: 127 })
    expect(parse133('D')).toEqual({ kind: 'finished', code: null })
    expect(parse133('D;x')).toEqual({ kind: 'finished', code: null })
    expect(parse133('Z')).toBeNull()
    expect(parse633('A;n1', 'n1')).toEqual({ kind: 'prompt' })
    expect(parse633('C;n1', 'n1')).toEqual({ kind: 'started' })
    expect(parse633('D;3;n1', 'n1')).toEqual({ kind: 'finished', code: 3 })
    for (const forged of ['A', 'A;', 'C;n2', 'D;3', 'D;3;n2']) expect(parse633(forged, 'n1')).toBeNull()
  })
  it('reads commands and folders only with the right nonce', () => {
    expect(parse633('E;echo a\\x3b b\\\\c;n1', 'n1')).toEqual({ kind: 'command', text: 'echo a; b\\c' })
    expect(parse633('E;echo;n2', 'n1')).toBeNull()
    expect(parse633('P;Cwd=/a\\x3b b;n1', 'n1')).toEqual({ kind: 'cwd', path: '/a; b' })
    expect(parse633('P;Cwd=/a', 'n1')).toBeNull()
    expect(parse633('P;Cwd=nope;n1', 'n1')).toBeNull()
    expect(parse633('X', 'n1')).toBeNull()
    expect(unescapeMark('\\x0a\\\\x41')).toBe('\n\\x41')
  })
  it('reads folders sent as file URLs, but only for this Mac', () => {
    expect(parse7('file:///a%20b', 'mac.local')).toEqual({ kind: 'cwd', path: '/a b' })
    expect(parse7('file://mac/a', 'mac.local')).toEqual({ kind: 'cwd', path: '/a' })
    expect(parse7('file://server/a', 'mac.local')).toBeNull()
    expect(parse7('file:///%zz', 'mac.local')).toBeNull()
    expect(parse7('junk', 'mac.local')).toBeNull()
  })
})
