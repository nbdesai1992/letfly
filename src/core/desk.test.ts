import { describe, expect, it } from 'vitest'
import { allIds, current, drop, edgesFor, emptyDesk, isFull, look, onDesk, place, reconcile, remove, resize, swapIn, toBackground, visibleIds, zoneAt, type Desk } from './desk'

const desk = (cols: string[][], bg: string[] = [], focus = cols[0]?.[0] ?? null): Desk => ({ ...emptyDesk(), cols, bg, focus })
const show = (d: Desk) => d.cols.map((c) => c.join('/')).join(' | ')

describe('placing', () => {
  it('fills beside, then below, up to two by two, and never a fifth', () => {
    let d = emptyDesk()
    for (const id of ['a', 'b', 'c', 'd']) d = place(d, id)!
    expect(show(d)).toBe('a/d | b/c')
    expect(isFull(d)).toBe(true)
    expect(place(d, 'e')).toBeNull()
  })
  it('goes next to the terminal asked for', () => {
    expect(show(place(desk([['a'], ['b']]), 'c', 'b')!)).toBe('a | b/c')
    expect(show(place(desk([['a'], ['b']]), 'c', 'a')!)).toBe('a/c | b')
    expect(show(place(desk([['a', 'x'], ['b']]), 'c', 'a')!)).toBe('a/x | b/c')
  })
  it('takes it out of the background and closes the view over the desk', () => {
    const d = place({ ...desk([['a']], ['b', 'c']), peek: 'b' }, 'b')!
    expect(d.bg).toEqual(['c'])
    expect(d.peek).toBeNull()
    expect(d.focus).toBe('b')
  })
  it('works on an empty desk and when nothing is focused', () => {
    expect(show(place(emptyDesk(), 'a')!)).toBe('a')
    expect(show(place({ ...desk([['a'], ['b']]), focus: null }, 'c')!)).toBe('a/c | b')
  })
})

describe('dropping', () => {
  const four = desk([['a', 'b'], ['c', 'd']], ['x', 'y'])
  it('splits to any side that has room', () => {
    const d = desk([['a']], ['x'])
    expect(show(drop(d, 'x', 'a', 'l'))).toBe('x | a')
    expect(show(drop(d, 'x', 'a', 'r'))).toBe('a | x')
    expect(show(drop(d, 'x', 'a', 't'))).toBe('x/a')
    expect(show(drop(d, 'x', 'a', 'b'))).toBe('a/x')
  })
  it('offers only the middle when the desk is full', () => {
    expect(edgesFor(four, 'x', 'a')).toEqual(['c'])
    expect(show(drop(four, 'x', 'a', 'l'))).toBe(show(four))
  })
  it('lets a terminal already there move, because it leaves a gap', () => {
    expect(edgesFor(four, 'a', 'c')).toEqual(['c'])
    expect(edgesFor(four, 'a', 'b')).toEqual(['t', 'b', 'c'])
    expect(show(drop(four, 'a', 'b', 'b'))).toBe('b/a | c/d')
    expect(show(drop(desk([['a'], ['b']]), 'a', 'b', 'r'))).toBe('b | a')
  })
  it('swaps places in the middle, or swaps in from the background', () => {
    expect(show(drop(four, 'a', 'd', 'c'))).toBe('d/b | c/a')
    const d = drop(four, 'x', 'b', 'c')
    expect(show(d)).toBe('a/x | c/d')
    expect(d.bg).toEqual(['b', 'y'])
    expect(allIds(d)).toHaveLength(6)
  })
  it('does nothing onto itself or onto something not there', () => {
    expect(edgesFor(four, 'a', 'a')).toEqual([])
    expect(zoneAt(four, 'a', 'a', 0.5, 0.5)).toBeNull()
    expect(drop(four, 'x', 'nope', 'c')).toBe(four)
    expect(swapIn(four, 'nope', 'a')).toBe(four)
  })
  it('reads the nearest edge, and the middle otherwise', () => {
    const d = desk([['a']], ['x'])
    expect(zoneAt(d, 'x', 'a', 0.9, 0.5)).toBe('r')
    expect(zoneAt(d, 'x', 'a', 0.1, 0.5)).toBe('l')
    expect(zoneAt(d, 'x', 'a', 0.5, 0.95)).toBe('b')
    expect(zoneAt(d, 'x', 'a', 0.5, 0.04)).toBe('t')
    expect(zoneAt(d, 'x', 'a', 0.5, 0.5)).toBe('c')
    expect(zoneAt(four, 'x', 'a', 0.01, 0.5)).toBe('c')
  })
})

describe('the background', () => {
  it('receives a terminal at the top, or where it was dropped', () => {
    const d = desk([['a'], ['b']], ['x', 'y'], 'a')
    expect(toBackground(d, 'a').bg).toEqual(['a', 'x', 'y'])
    expect(toBackground(d, 'a', 1).bg).toEqual(['x', 'a', 'y'])
    expect(toBackground(d, 'a', 99).bg).toEqual(['x', 'y', 'a'])
    expect(toBackground(d, 'a').focus).toBe('b')
  })
  it('can be reordered', () => {
    expect(toBackground(desk([['a']], ['x', 'y', 'z']), 'z', 0).bg).toEqual(['z', 'x', 'y'])
  })
  it('opens over the desk without joining it', () => {
    const d = look(desk([['a']], ['x']), 'x')
    expect(show(d)).toBe('a')
    expect(current(d)).toBe('x')
    expect(visibleIds(d)).toEqual(['a', 'x'])
    expect(current(look(d, 'a'))).toBe('a')
    expect(look(d, 'gone')).toBe(d)
  })
})

describe('sizes', () => {
  it('stay between a fifth and four fifths', () => {
    const d = desk([['a', 'b'], ['c']])
    expect(resize(d, 'x', 0.7).split.x).toBe(0.7)
    expect(resize(d, 'x', 0.01).split.x).toBe(0.2)
    expect(resize(d, 1, 5).split.y).toEqual([0.5, 0.8])
    expect(resize(d, 0, NaN)).toBe(d)
  })
})

describe('closing and coming back', () => {
  it('closes the gap and moves the focus', () => {
    const d = remove(desk([['a', 'b'], ['c']], [], 'c'), 'c')
    expect(show(d)).toBe('a/b')
    expect(d.focus).toBe('a')
    expect(remove(desk([['a']]), 'a').focus).toBeNull()
    expect(remove({ ...desk([['a']], ['x']), peek: 'x' }, 'x').peek).toBeNull()
  })
  it('matches a saved desk to what is really running', () => {
    const d = reconcile(desk([['a', 'gone'], ['b']], ['x', 'gone2', 'a'], 'gone'), ['a', 'b', 'x', 'new'])
    expect(show(d)).toBe('a | b')
    expect(d.bg).toEqual(['x', 'new'])
    expect(d.focus).toBe('a')
    expect(onDesk(d, 'new')).toBe(false)
  })
  it('never restores more than two by two', () => {
    const d = reconcile(desk([['a', 'b', 'c'], ['d'], ['e']]), ['a', 'b', 'c', 'd', 'e'])
    expect(show(d)).toBe('a/b | d')
    expect(d.bg).toEqual(['c', 'e'])
  })
})

describe('sending a terminal back that was open over the desk', () => {
  it('closes it, and leaves any other one open', () => {
    const d: Desk = { ...emptyDesk(), cols: [['a']], bg: ['b', 'c'], focus: 'a', peek: 'b' }
    expect(toBackground(d, 'b').peek).toBeNull()
    expect(toBackground(d, 'c').peek).toBe('b')
  })
})
