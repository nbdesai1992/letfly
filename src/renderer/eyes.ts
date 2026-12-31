import { current } from '../core/desk'
import { markOf } from '../core/turns'
import { AWAY, Eyes, type Look } from '../core/unread'
import { app, get, set, showsTerms, subscribe } from './store'
import { views } from './views'

/** Watches whether the picked terminal is really being read, and says so when it is. */
const eyes = new Eyes()
let on: string | null = null
let reading: string | null = null
/** Tests run in a window that is never in front. */
let front: (() => boolean) | null = null
export const pretendFront = (is: boolean): void => void (front = () => is)
let idle = (): Promise<number> => app.idle()
export const pretendIdle = (seconds: number): void => void (idle = () => Promise.resolve(seconds))
let asking = false

/** The terminal picked, when its own text is what is showing. */
function picked(): string | null {
  const s = get()
  const id = current(s.desk)
  return id && s.terms[id] && (showsTerms(s) || s.desk.peek) && !s.traced.includes(id) && !s.sheet && !s.silent[id] ? id : null
}

function lookAt(id: string): Look | null {
  const v = views.get(id)
  if (!v) return null
  return { front: (front ?? (() => document.hasFocus()))(), picked: true, atEnd: v.atEnd(), full: v.full() }
}

function check(): void {
  const id = picked()
  const l = id ? lookAt(id) : null
  if (id !== on) {
    on = id
    eyes.reset()
    if (get().held && get().held !== id) set({ held: null })
  }
  // Where you stop reading is where the new part starts, unless it is already waiting to be read.
  const now = id && l?.front && (l.full || l.atEnd) ? id : null
  if (reading && now !== reading) {
    const t = get().terms[reading]
    if (t && markOf(t) !== 'back') {
      app.left(reading)
      views.get(reading)?.leave()
    }
  }
  reading = now
  if (!id || !l) return
  const t = get().terms[id]!
  if (markOf(t) !== 'back' || get().held === id) return eyes.reset()
  if (!eyes.look(l, performance.now()) || asking) return
  // On screen, in front, at the end. But is anyone there?
  asking = true
  void idle().then((s) => {
    asking = false
    if (s < AWAY && picked() === id && get().held !== id) app.mark(id, 'seen')
  })
}

/** A key pressed in a full-screen program is proof enough. */
export function pressed(id: string): void {
  if (picked() !== id || get().held === id) return
  const l = lookAt(id)
  if (l && eyes.key(l) && markOf(get().terms[id]!) === 'back') app.mark(id, 'seen')
}

export function startWatching(): void {
  setInterval(check, 150)
  let desk = get().desk
  subscribe(() => {
    if (get().desk === desk) return
    desk = get().desk
    check()
  })
}
