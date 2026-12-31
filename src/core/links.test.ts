import { describe, expect, it } from 'vitest'
import { disguised } from './links'

describe('a link that says one thing and goes to another', () => {
  it('is caught when it reads like a website', () => {
    expect(disguised('https://github.com/login', 'https://evil.example/login')).toBe('evil.example')
    expect(disguised('github.com', 'https://github.com.evil.example/')).toBe('github.com.evil.example')
    expect(disguised('see www.apple.com now', 'http://1.2.3.4/')).toBe('1.2.3.4')
    expect(disguised('Pull request', 'https://github.com@evil.example/')).toBe('evil.example')
    expect(disguised('x', 'not an address')).toBe('not an address')
  })
  it('is left alone when it is honest, or only words', () => {
    for (const [shown, to] of [['github.com', 'https://github.com/x'], ['github.com', 'https://gist.github.com/x'], ['www.apple.com', 'https://apple.com'], ['#123', 'https://github.com/a/b/pull/123'], ['src/main.rs', 'https://github.com/a'], ['install.sh', 'https://example.com'], ['me@example.com', 'mailto:me@example.com'], ['the docs', 'https://example.com']] as const) expect(disguised(shown, to)).toBeNull()
  })
})
