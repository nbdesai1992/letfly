import type { ReactNode } from 'react'
import type { Note } from '../core/agent'
import { cut } from '../core/names'
import { clock } from '../core/turns'
import { Mark } from './Desk'
import { I } from './icons'
import { toggleFold, use, type Term } from './store'

/** Three or four bullets. The first thing that comes next carries the terminal's own mark. */
export function Bullets({ t, kind, note }: { t: Term; kind: keyof Note; note: Note }) {
  return (
    <ul className="bl">
      {note[kind].map((x, i) => (
        <li key={i} className={kind === 'next' && !i ? 'now' : ''} title={x}>
          {kind === 'done' ? I.check : i ? <i className="pl" /> : <Mark t={t} />}
          <span>{x}</span>
        </li>
      ))}
      {!note[kind].length && <li className="no">Nothing yet</li>}
    </ul>
  )
}

/** What was done and what comes next, under a terminal's name, to jog your memory. */
export function Summary({ t }: { t: Term }) {
  const shut = use((s) => s.fold.includes(t.id))
  const note = t.agent!.note!
  const fold = (label: ReactNode) => (
    <button data-act="fold" aria-expanded={!shut} title={shut ? 'Show the summary' : 'Fold the summary'} onClick={() => toggleFold(t.id)}>
      {shut ? I.right : I.down}
      {label}
    </button>
  )
  if (shut) return <div className="su shut"><h5>{fold('Next')}<span>{note.next[0] ?? 'Nothing planned'}</span></h5></div>
  return (
    <div className="su">
      <div className="sg2">
        <div><h5>{fold('Done')}</h5><Bullets t={t} kind="done" note={note} /></div>
        <div><h5>Next</h5><Bullets t={t} kind="next" note={note} /></div>
      </div>
    </div>
  )
}

/** The same, for a terminal you are only pointing at. */
export function Reminder({ t, where, last }: { t: Term; where: string; last: { text: string; code: number | null }[] }) {
  const a = t.agent
  return (
    <>
      <b>{where}</b>
      <p>{a?.asked ? `You asked at ${clock(a.askedAt!)}. ${cut(a.asked, 96)}` : a ? 'Ready for a first request' : 'Plain shell'}</p>
      {a?.note && (
        <>
          {a.note.done.length > 0 && <><h5>Done</h5><Bullets t={t} kind="done" note={a.note} /></>}
          <h5>Next</h5>
          <Bullets t={t} kind="next" note={a.note} />
        </>
      )}
      {!a && last.length > 0 && (
        <>
          <h5>Last commands</h5>
          <ul className="bl">{last.map((c, i) => <li key={i}><i className="pl" /><span>{cut(c.text, 40)}{c.code ? ', failed' : ''}</span></li>)}</ul>
        </>
      )}
    </>
  )
}
