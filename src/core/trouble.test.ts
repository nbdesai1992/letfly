import { describe as group, expect, it } from 'vitest'
import { describe } from './trouble'

const error = (name: string, code: string | undefined, stack: string[]): Error => Object.assign(new Error('secret /Users/someone/x'), { name, stack: [`${name}: secret /Users/someone/x`, ...stack.map((s) => `    at ${s}`)].join('\n') }, code ? { code } : {})

group('an unexpected error', () => {
  it('is noted by kind and place, without its message or your folders', () => {
    const got = describe(error('TypeError', undefined, ['openWindow (file:///Users/someone/Letfly.app/Contents/Resources/app/out/main/index.js:10:5)', 'node:internal/x:1:1']))!
    expect(got).toBe('TypeError\n  at openWindow (main/index.js:10:5)\n  at node:internal/x:1:1')
    expect(got).not.toContain('secret')
    expect(got).not.toContain('/Users')
    expect(describe('just text')).toBe('string')
  })
  it('that Node throws after a connection is closed on purpose is nothing', () => {
    const at = ['new ErrnoException (node:internal/errors:734:23)', 'Pipe.onStreamRead (node:internal/stream_base_commons:221:20)']
    expect(describe(error('RangeError', 'ERR_OUT_OF_RANGE', at))).toBeNull()
    // The same kind of error from our own code is still worth knowing.
    expect(describe(error('RangeError', 'ERR_OUT_OF_RANGE', [...at, 'ours (/x/out/main/index.js:1:1)']))).not.toBeNull()
  })
})
