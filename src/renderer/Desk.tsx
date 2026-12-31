import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isFull } from '../core/desk'
import { inside, tilde, under } from '../core/names'
import { I } from './icons'
import { get, nameOf, newTerminal, hereOr, set, split, swapIn, toBackground, toDesk, use, type State, type Term } from './store'
import { views } from './views'

export const busy = (t: Term): 'work' | 'idle' => (t.running ? 'work' : 'idle')
export const Mark = ({ t }: { t: Term }) => <i className={`m ${busy(t)}`} data-mark={t.id} />

let made: { from: State['terms']; lines: Record<string, string> } | null = null
/** The line under a terminal's name. Worked out once for all of them, whenever one changes. */
export function doing(s: State, id: string): string {
  if (made?.from !== s.terms) made = { from: s.terms, lines: under(Object.values(s.terms)) }
  return made!.lines[id] ?? ''
}

function Screen({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null)
  const over = use((s) => s.over === id)
  useLayoutEffect(() => {
    const el = box.current!
    const v = views.get(id)
    v?.mount(el)
    return () => v?.unmount(el)
  }, [id])
  return (
    <div className={`screen${over ? ' over' : ''}`}>
      <div ref={box} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}

function Find({ id }: { id: string }) {
  const [text, setText] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const v = views.get(id)
  const opts = { decorations: { matchBackground: '#57544d', activeMatchBackground: '#e2b968', matchOverviewRuler: '#8b8880', activeMatchColorOverviewRuler: '#e2b968' } }
  useEffect(() => box.current?.focus(), [])
  useEffect(() => () => void (v?.search.clearDecorations(), v?.focus()), [v])
  const go = (back: boolean, live = false): void => {
    if (!v) return
    if (!text) v.search.clearDecorations()
    else if (back) v.search.findPrevious(text, opts)
    else v.search.findNext(text, { ...opts, incremental: live })
  }
  useEffect(() => go(true, true), [text])
  return (
    <div className="find" role="search">
      <input ref={box} aria-label="Find" placeholder="Find" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go(!e.shiftKey)
          if (e.key === 'Escape') set({ find: null })
          e.stopPropagation()
        }} />
      <button className="ib" aria-label="Previous" data-tt="Previous (Return)" onClick={() => go(true)}>{I.up}</button>
      <button className="ib" aria-label="Next" data-tt="Next (Shift Return)" onClick={() => go(false)}>{I.down}</button>
      <button className="ib" aria-label="Close" onClick={() => set({ find: null })}>{I.close}</button>
    </div>
  )
}

function Pane({ id, over, grow }: { id: string; over?: boolean; grow: number }) {
  const t = use((s) => s.terms[id])
  const focused = use((s) => (s.desk.peek ?? s.desk.focus) === id)
  const full = use((s) => isFull(s.desk))
  const pick = use((s) => s.pick)
  const home = use((s) => s.home)
  const root = use((s) => (s.terms[id] ? inside(s.terms[id]!.cwd, s.roots, s.home) : null))
  const finding = use((s) => s.find === id)
  const silent = use((s) => !!s.silent[id])
  const to = use((s) => (s.drag?.to?.kind === 'pane' && s.drag.to.target === id ? s.drag.to.edge : null))
  const what = use((s) => doing(s, id))
  const swaps = use((s) => !!s.drag && s.desk.cols.some((c) => c.includes(s.drag!.id)))
  if (!t) return null
  const says = { l: 'Put on the left', r: 'Put on the right', t: 'Put above', b: 'Put below', c: swaps ? 'Swap places' : `Swap in. ${nameOf(t.cwd)} goes to the background` }
  return (
    <article className={`pane${focused ? ' focus' : ''}`} data-pane={id} data-st={busy(t)} style={{ flexGrow: grow }}>
      <header className="ph" data-id={id}>
        <Mark t={t} />
        <div className="t">
          <b title={tilde(t.cwd, home)}>{nameOf(t.cwd)}{root && <i> in {root}</i>}</b>
          <small><span className="tk" title={what}>{what}</span></small>
        </div>
        <div className="acts">
          {over ? (
            <>
              <button data-act="desk" onClick={() => toDesk(id)}>Put on desk</button>
              <button data-act="close" onClick={() => set({ desk: { ...get().desk, peek: null } })}>Close</button>
            </>
          ) : (
            <>
              <button className="sp" data-act="split" disabled={full} data-tt={full ? 'Four is the most' : 'New terminal in the same folder (⌘\\)'} onClick={() => split(id)}>Split</button>
              <button data-act="bg" data-tt="Keeps running, off the desk (⇧⌘B)" onClick={() => toBackground(id)}>To background</button>
            </>
          )}
        </div>
      </header>
      {silent && (
        <div className="quiet" role="status">
          Not responding
          <button className="link" data-restart={id} onClick={() => set({ sheet: { kind: 'restart', id } })}>Restart…</button>
        </div>
      )}
      <Screen id={id} />
      {finding && <Find id={id} />}
      {to && <div className={`drop ${to}`}>{says[to]}</div>}
      {pick && !over && (
        <button className="pick" data-pick={id} onClick={() => swapIn(pick, id)}>
          <span>Swap here<small>{nameOf(t.cwd)}, {what} goes to the background</small></span>
        </button>
      )}
    </article>
  )
}

export function Stage() {
  const d = use((s) => s.desk)
  const any = use((s) => Object.keys(s.terms).length > 0)
  // Typing goes to whichever terminal is in front.
  const front = d.peek ?? d.focus
  const quiet = use((s) => !!s.sheet || !!s.making || !!s.find)
  useEffect(() => {
    if (front && !quiet) views.get(front)?.focus()
  }, [front, quiet, d.cols])
  return (
    <section className="mid" id="mid">
      <div className="stage" id="stage" aria-label="Desk">
        {d.cols.length === 0 && (
          <div className="empty">
            {any ? 'The desk is clear. Drag a terminal here, or start a new one.' : 'Start a terminal, or add a folder in the Explorer and open one there.'}
            <br />
            <button className="btn" onClick={() => void newTerminal({ cwd: hereOr() })}>New terminal</button>
          </div>
        )}
        {d.cols.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && <div className="gut v" data-gut="x" />}
            <div className="col" style={{ flexGrow: d.cols.length > 1 ? (i ? 1 - d.split.x : d.split.x) : 1 }}>
              {c.map((id, r) => (
                <Fragment key={id}>
                  {r > 0 && <div className="gut h" data-gut={i} />}
                  <Pane id={id} grow={c.length > 1 ? (r ? 1 - d.split.y[i as 0 | 1] : d.split.y[i as 0 | 1]) : 1} />
                </Fragment>
              ))}
            </div>
          </Fragment>
        ))}
      </div>
      {d.peek && (
        <div className="peek" id="peek" onPointerDown={(e) => e.target === e.currentTarget && set({ desk: { ...d, peek: null } })}>
          <Pane id={d.peek} over grow={1} />
        </div>
      )}
    </section>
  )
}
