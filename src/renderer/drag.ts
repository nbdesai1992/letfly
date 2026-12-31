import * as D from '../core/desk'
import { app, get, look, set, showsTerms, swapIn, toBackground, toDesk, type Drag } from './store'

/** Picking up a terminal and putting it down, and pulling the dividers. */
let held: { id: string; x: number; y: number; row: boolean } | null = null
let gutter: { which: 'x' | 0 | 1; box: DOMRect } | null = null
let raf = 0

function aim(id: string, x: number, y: number): Drag['to'] {
  const el = document.elementFromPoint(x, y)
  if (!el) return null
  const d = get().desk
  const row = el.closest<HTMLElement>('.row')
  const sec = el.closest<HTMLElement>('.sec')
  const pane = el.closest<HTMLElement>('.stage .pane')
  if (sec?.dataset.sec === 'bg') {
    if (!row) return { kind: 'bg', before: null, after: null }
    if (row.dataset.id === id) return null
    const b = row.getBoundingClientRect()
    return y > b.top + b.height / 2 ? { kind: 'bg', before: null, after: row.dataset.id! } : { kind: 'bg', before: row.dataset.id!, after: null }
  }
  if (el.closest('[data-rail=terms]')) return { kind: 'bg', before: null, after: null }
  if (sec && !D.onDesk(d, id)) return { kind: 'desk' }
  if (pane) {
    const target = pane.dataset.pane!
    const b = pane.getBoundingClientRect()
    const edge = D.zoneAt(d, id, target, (x - b.left) / b.width, (y - b.top) / b.height)
    return edge ? { kind: 'pane', target, edge } : null
  }
  return !d.cols.length && el.closest('.stage') ? { kind: 'first' } : null
}

function finish(drag: Drag): void {
  const { id, to } = drag
  const s = get()
  set({ drag: null })
  if (!to) return
  if (to.kind === 'desk') toDesk(id)
  else if (to.kind === 'bg') {
    const rest = s.desk.bg.filter((x) => x !== id)
    const at = to.before ? rest.indexOf(to.before) : to.after ? rest.indexOf(to.after) + 1 : rest.length
    toBackground(id, at)
  } else if (to.kind === 'first') toDesk(id)
  else if (to.edge === 'c' && !D.onDesk(s.desk, id)) swapIn(id, to.target)
  else {
    const was = D.onDesk(s.desk, id)
    set({ desk: D.drop(s.desk, id, to.target, to.edge) })
    if (!was && D.onDesk(get().desk, id)) app.moved(id, 'put_on_desk')
  }
}

export function startDragging(): void {
  document.addEventListener('pointerdown', (e) => {
    const el = e.target as HTMLElement
    if (e.button || e.ctrlKey) return
    const g = el.closest<HTMLElement>('.gut')
    if (g) {
      e.preventDefault()
      const which = g.dataset.gut === 'x' ? 'x' : (Number(g.dataset.gut) as 0 | 1)
      gutter = { which, box: g.parentElement!.getBoundingClientRect() }
      return
    }
    const h = el.closest<HTMLElement>('.row, .ph')
    if (!h || el.closest('button, input') || get().pick) return
    held = { id: h.dataset.id!, x: e.clientX, y: e.clientY, row: h.classList.contains('row') }
  })
  document.addEventListener('pointermove', (e) => {
    if (gutter) {
      const { which, box } = gutter
      set({ desk: D.resize(get().desk, which, which === 'x' ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height) })
      return
    }
    if (!held) return
    if (!get().drag) {
      if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < 5) return
      document.body.classList.add('dragging')
      if (get().desk.peek) set({ desk: { ...get().desk, peek: null } })
      if (!showsTerms(get())) set({ view: 'term' })
    }
    const { clientX: x, clientY: y } = e
    cancelAnimationFrame(raf)
    const id = held.id
    const list = document.querySelector('.terms')
    if (list) {
      const b = list.getBoundingClientRect()
      if (x < b.right && y > b.bottom - 24 && y < b.bottom) list.scrollTop += 10
      else if (x < b.right && y < b.top + 24 && y > b.top) list.scrollTop -= 10
    }
    set({ drag: { id, x, y, to: aim(id, x, y) } })
  })
  const end = (): void => {
    document.body.classList.remove('dragging')
    gutter = null
    const h = held
    held = null
    const drag = get().drag
    if (drag) finish(drag)
    else if (h && (h.row || get().desk.focus !== h.id)) look(h.id)
  }
  document.addEventListener('pointerup', end)
  document.addEventListener('pointercancel', () => {
    held = gutter = null
    document.body.classList.remove('dragging')
    set({ drag: null })
  })
  // A file dropped anywhere else must never replace the app's window with the file.
  for (const k of ['dragover', 'drop'] as const) window.addEventListener(k, (e) => e.preventDefault())
}
