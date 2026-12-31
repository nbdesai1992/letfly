import { useLayoutEffect, useRef } from 'react'
import { deskIds } from '../core/desk'
import { ago, inside } from '../core/names'
import { counts, headline, markOf, status } from '../core/turns'
import { doing, Mark, Tag, usePing } from './Desk'
import { I } from './icons'
import { get, goNext, inOrder, look, nameOf, reduced, set, hereOr, showSide, tidy, toBackground, toDesk, use, type Term } from './store'

/** All terminals in list order. The same array until something about them changes. */
let made: { terms: unknown; desk: unknown; turns: Term[] } | null = null
const turns = (s: ReturnType<typeof get>): Term[] => {
  if (made?.terms !== s.terms || made?.desk !== s.desk) made = { terms: s.terms, desk: s.desk, turns: inOrder(s) as Term[] }
  return made!.turns
}

function Row({ id, bg }: { id: string; bg?: boolean }) {
  const t = use((s) => s.terms[id])
  const on = use((s) => (s.desk.peek ?? s.desk.focus) === id)
  const now = use((s) => s.now)
  const lift = use((s) => s.drag?.id === id)
  const silent = use((s) => !!s.silent[id])
  const root = use((s) => (s.terms[id] ? inside(s.terms[id]!.cwd, s.roots, s.home) : null))
  const line2 = use((s) => doing(s, id))
  const line = use((s) => (s.drag?.to?.kind === 'bg' ? (s.drag.to.before === id ? 'before' : s.drag.to.after === id ? 'after' : '') : ''))
  const ping = usePing(t ? markOf(t) : 'idle')
  if (!t) return null
  const st = markOf(t)
  const name = nameOf(t.cwd)
  const fresh = st === 'back' || st === 'ask'
  const when = t.agent?.at ?? t.rang ?? t.since
  const what = silent ? 'Not responding' : line2 === t.shell ? '' : fresh ? `${line2}, ${now - when < 60_000 ? 'just now' : `${ago(now - when)} ago`}` : line2
  return (
    <div className={`row${on ? ' on' : ''}${ping ? ' ping' : ''}${lift ? ' lift' : ''}${line ? ` ${line}` : ''}`} data-id={id} data-st={st} tabIndex={0} role="button"
      aria-label={`${name}${line2 && line2 !== t.shell ? `, ${line2}` : ''}. ${status(t, now)}`}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && look(id)}>
      <Mark t={t} />
      <div className="n">{name}</div>
      <div>
        <span className="w">{fresh ? <Tag t={t} /> : t.agent || t.running ? ago(now - when) : 'shell'}</span>
        <button className="go" data-go={id} onClick={() => (bg ? toDesk(id) : toBackground(id))}>{bg ? 'Put on desk' : 'To background'}</button>
      </div>
      {(what || root) && <div className="s">{what || `in ${root}`}</div>}
    </div>
  )
}

export function Terms() {
  const d = use((s) => s.desk)
  const terms = use((s) => s.terms)
  const into = use((s) => (s.drag?.to?.kind === 'desk' ? 'desk' : s.drag?.to?.kind === 'bg' && !s.drag.to.before && !s.drag.to.after ? 'bg' : ''))
  const box = useRef<HTMLDivElement>(null)
  const was = useRef(new Map<string, number>())
  const here = deskIds(d)
  // Rows glide to their new places, so it is clear what moved.
  useLayoutEffect(() => {
    const next = new Map<string, number>()
    for (const r of box.current?.querySelectorAll<HTMLElement>('.row') ?? []) {
      const top = r.offsetTop
      const old = was.current.get(r.dataset.id!)
      if (old !== undefined && old !== top && !reduced()) r.animate([{ transform: `translateY(${old - top}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.3,0,.1,1)' })
      next.set(r.dataset.id!, top)
    }
    was.current = next
  }, [d.cols, d.bg])
  const idle = d.bg.filter((id) => terms[id] && !terms[id]!.running).length
  return (
    <div className="terms" id="terms" ref={box}>
      <div className={`sec${into === 'desk' ? ' into' : ''}`} data-sec="desk">
        <div className="sh">
          <b>On the desk</b>
          <span>{here.length} of 4</span>
          <button className="link" id="newterm" onClick={() => set({ sheet: { kind: 'new', cwd: hereOr() } })}>New terminal</button>
        </div>
        {here.map((id) => <Row key={id} id={id} />)}
        {!here.length && <div className="sh"><span>Nothing yet</span></div>}
      </div>
      <div className={`sec${into === 'bg' ? ' into' : ''}`} data-sec="bg">
        <div className="sh">
          <b>Background</b>
          <span id="counts">{counts(d.bg.flatMap((id) => terms[id] ?? []))}</span>
          {idle > 0 && <button className="link" id="tidy" onClick={tidy}>Clear idle</button>}
        </div>
        {d.bg.map((id) => <Row key={id} id={id} bg />)}
        {!d.bg.length && <div className="sh"><span>Nothing here</span></div>}
      </div>
    </div>
  )
}

/** One button for whatever is waiting. It stays in the same place, so it can be pressed without looking. */
export function Next() {
  const { count, text } = headline(use(turns))
  return (
    <button className={`next${count ? '' : ' none'}`} id="next" onClick={goNext}>
      {text}
      <kbd>Next ⌘J</kbd>
    </button>
  )
}

export function Rail() {
  const side = use((s) => s.side)
  const { count } = headline(use(turns))
  const into = use((s) => s.drag?.to?.kind === 'bg' && s.side !== 'terms')
  const items = [['terms', 'Terminals', I.term], ['ex', 'Explorer (⇧⌘E)', I.files]] as const
  return (
    <nav className="rail" id="rail" aria-label="Side panel">
      {items.map(([k, label, icon]) => (
        <button key={k} data-rail={k} className={k === 'terms' && into ? 'into' : ''} aria-pressed={side === k} aria-label={`${label}${k === 'terms' && count ? `, ${count} new` : ''}`} data-tt={label} onClick={() => void showSide(k)}>{icon}{k === 'terms' && count > 0 && <span className="badge">{count}</span>}</button>
      ))}
    </nav>
  )
}

export function Bar() {
  const view = use((s) => s.view)
  const d = use((s) => s.desk)
  const now = use((s) => s.now)
  const terms = use((s) => s.terms)
  const dot = (id: string) => {
    const t: Term | undefined = terms[id]
    if (!t) return null
    const label = `${nameOf(t.cwd)}, ${doing(get(), id)}. ${status(t, now)}`
    return <button key={id} data-open={id} className={(d.peek ?? d.focus) === id ? 'on' : ''} aria-label={label} onClick={() => look(id)}><Mark t={t} /></button>
  }
  return (
    <div className="bar">
      <div className="lights" />
      <div className="seg" id="views" aria-label="View">
        {([['term', 'Terminals'], ['files', 'Files'], ['day', 'Day']] as const).map(([v, label]) => <button key={v} data-view={v} aria-pressed={view === v} onClick={() => set({ view: v, desk: { ...get().desk, peek: null } })}>{label}</button>)}
      </div>
      <div className="strip" id="strip">
        {d.cols.length > 0 && <>Desk<div>{d.cols.map((c, i) => <div className="c" key={i}>{c.map(dot)}</div>)}</div></>}
        {d.bg.length > 0 && <>Background<div>{d.bg.map(dot)}</div></>}
      </div>
    </div>
  )
}
