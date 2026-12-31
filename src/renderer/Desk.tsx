import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isFull } from '../core/desk'
import { cut, inside, rootOf, tilde, under } from '../core/names'
import { brief, clock, markOf, type Mark as Kind } from '../core/turns'
import { I } from './icons'
import { Day } from './Day'
import { Files } from './Files'
import { Summary } from './Summary'
import { Trace } from './Trace'
import { addFolder, folderInfo, get, nameOf, newTerminal, hereOr, set, split, swapIn, app, markUnread, toBackground, toDesk, toggleTrace, use, type State, type Term } from './store'
import { views } from './views'

export const Mark = ({ t }: { t: Term }) => <i className={`m ${markOf(t)}`} data-mark={t.id} />

const TAG: Partial<Record<Kind, string>> = { back: 'Finished', ask: 'Needs you' }
export const Tag = ({ t }: { t: Term }) => (TAG[markOf(t)] ? <em className={`tag ${markOf(t)}`}>{TAG[markOf(t)]}</em> : null)

/** Pulses for a moment when something comes back, so the eye finds it. */
export function usePing(st: Kind): boolean {
  const was = useRef(st)
  const [ping, setPing] = useState(false)
  useEffect(() => {
    const came = was.current !== st && (st === 'back' || st === 'ask') && was.current !== 'read'
    was.current = st
    if (!came) return setPing(false)
    setPing(true)
    const t = setTimeout(() => setPing(false), 2800)
    return () => clearTimeout(t)
  }, [st])
  return ping
}

let made: { from: State['terms']; lines: Record<string, string> } | null = null
/** The line under a terminal's name. Worked out once for all of them, whenever one changes. */
export function doing(s: State, id: string): string {
  if (made?.from !== s.terms) made = { from: s.terms, lines: under(Object.values(s.terms).map((t) => (t.agent ? { ...t, running: t.agent.title ?? 'Claude Code' } : t))) }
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

/** Which tools this terminal has, when its folder has more than one set. Click to change. */
function EnvChip({ t }: { t: Term }) {
  const folder = use((s) => s.folders[rootOf(t.cwd, s.roots) ?? t.cwd])
  if (!t.env && !t.settingsFile && (!folder || (folder.envs.length < 2 && !folder.files.length))) return null
  const label = t.env?.label ?? 'Login shell'
  return (
    <button className="chip" data-env={t.id} title={`Environment: ${label}${t.settingsFile ? `, with ${t.settingsFile}` : ''}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        void folderInfo(t.cwd).then((i) => set({ menu: { x: r.left, y: r.bottom + 3, on: { kind: 'env', id: t.id, folder: i } } }))
      }}>
      {label.split(' (')[0]}
    </button>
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
  const traced = use((s) => s.traced.includes(id))
  const now = use((s) => s.now)
  const ping = usePing(t ? markOf(t) : 'idle')
  const to = use((s) => (s.drag?.to?.kind === 'pane' && s.drag.to.target === id ? s.drag.to.edge : null))
  const what = use((s) => doing(s, id))
  const swaps = use((s) => !!s.drag && s.desk.cols.some((c) => c.includes(s.drag!.id)))
  if (!t) return null
  const st = markOf(t)
  const says = { l: 'Put on the left', r: 'Put on the right', t: 'Put above', b: 'Put below', c: swaps ? 'Swap places' : `Swap in. ${nameOf(t.cwd)} goes to the background` }
  return (
    <article className={`pane${focused ? ' focus' : ''}`} data-pane={id} data-st={st} style={{ flexGrow: grow }}>
      <header className={`ph${ping ? ' ping' : ''}`} data-id={id}>
        <Mark t={t} />
        <div className="t">
          <b title={tilde(t.cwd, home)}>{nameOf(t.cwd)}{root && <i> in {root}</i>} <Tag t={t} /></b>
          <small><span className="tk" title={t.agent?.asked ? `You asked at ${clock(t.agent.askedAt!)}. ${cut(t.agent.asked, 300)}` : what}>{what}</span><span className="stt">{brief(t, now)}</span><EnvChip t={t} /></small>
        </div>
        <div className="acts">
          {t.agent?.st === 'read' && (
            <>
              <button className="minor" data-act="unread" onClick={() => markUnread(id)}>Mark unread</button>
              <button className="minor" data-act="done" onClick={() => app.mark(id, 'done')}>Done</button>
            </>
          )}
          <button data-act="trace" aria-pressed={traced} data-tt="What was asked and what was done" onClick={() => toggleTrace(id)}>Trace</button>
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
      {t.resume && !t.running && (
        <div className="quiet" role="status">
          <span>Claude was here{t.resume.title ? `: ${t.resume.title}` : ''}</span>
          <button className="link" data-resume={id} data-tt="Opens the same conversation again" onClick={() => app.resume(id)}>Resume</button>
        </div>
      )}
      {t.agent?.note && <Summary t={t} />}
      {traced ? <Trace t={t} /> : <Screen id={id} />}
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

/** The first thing anyone sees, and what an empty desk goes back to. */
function Welcome() {
  const first = use((s) => s.roots[0])
  if (first)
    return (
      <div className="empty first">
        <h1>Start in {nameOf(first)}</h1>
        <p>Or right-click any folder on the left and choose Open in Integrated Terminal.</p>
        <button className="btn hi" id="w-claude" onClick={() => void newTerminal({ cwd: first, claude: true })}>Claude Code</button>
        <button className="btn" id="w-term" onClick={() => void newTerminal({ cwd: first })}>Terminal</button>
      </div>
    )
  return (
    <div className="empty first">
      <h1>Run many terminals. Read the ones that come back.</h1>
      <p>Four fit on the desk. The rest keep running in the background, and turn blue when they have something for you, or orange when they need you.</p>
      <p>Choose a folder you work in to begin.</p>
      <button className="btn hi" id="w-folder" onClick={() => void addFolder()}>Choose a Folder…</button>
      <button className="btn" id="w-term" onClick={() => void newTerminal({ cwd: hereOr() })}>Just open a terminal</button>
    </div>
  )
}

export function Stage() {
  const d = use((s) => s.desk)
  const any = use((s) => Object.keys(s.terms).length > 0)
  // Typing goes to whichever terminal is in front.
  const front = d.peek ?? d.focus
  const quiet = use((s) => !!s.sheet || !!s.making || !!s.find || (s.view !== 'term' && !s.desk.peek))
  useEffect(() => {
    if (front && !quiet) views.get(front)?.focus()
  }, [front, quiet, d.cols])
  // What each terminal's folder offers, for the label in its header.
  const where = use((s) => Object.values(s.terms).map((t) => rootOf(t.cwd, s.roots) ?? t.cwd).toSorted().join('\n'))
  useEffect(() => {
    for (const p of new Set(where.split('\n'))) if (p && !get().folders[p]) void folderInfo(p).catch(() => {})
  }, [where])
  const view = use((s) => s.view)
  const beside = use((s) => s.beside)
  const terms = view === 'term' || (view === 'files' && beside)
  return (
    <section className={`mid${view === 'files' && beside ? ' beside' : ''}`} id="mid">
      {view === 'day' && <Day />}
      {terms && <div className="stage" id="stage" aria-label="Desk">
        {d.cols.length === 0 && (
          any ? (
            <div className="empty">
              The desk is clear. Drag a terminal here, or start a new one.
              <br />
              <button className="btn" onClick={() => void newTerminal({ cwd: hereOr() })}>New terminal</button>
            </div>
          ) : <Welcome />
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
      </div>}
      {view === 'files' && <Files />}
      {d.peek && (
        <div className="peek" id="peek" onPointerDown={(e) => e.target === e.currentTarget && set({ desk: { ...d, peek: null } })}>
          <Pane id={d.peek} over grow={1} />
        </div>
      )}
    </section>
  )
}
