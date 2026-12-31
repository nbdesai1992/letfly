import { useEffect, useMemo, useRef, useState } from 'react'
import { axis, dateOf, nextDate, readDay, readEntries, type Bar, type DayRow } from '../core/day'
import { clock, dur } from '../core/turns'
import { app, use } from './store'

const WORDS: Record<Bar, string> = { work: 'Agent working', back: 'Finished, not read', read: 'Read, not answered', ask: 'Waiting for you' }
const spell = (n: number): string => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n] ?? String(n)
const long = (date: string, today: string): string => (date === today ? 'Today' : date === nextDate(today, -1) ? 'Yesterday' : new Date(`${date}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))

interface TipAt {
  x: number
  y: number
  big: string
  small: string
}
/** Kept apart, so moving the pointer never draws the whole page again. */
function DayTip({ tell }: { tell: (fn: (t: TipAt | null) => void) => void }) {
  const [tip, setTip] = useState<TipAt | null>(null)
  useEffect(() => tell(setTip), [tell])
  return tip && <div className="tip two" style={{ left: Math.min(tip.x, innerWidth - 320), top: tip.y }}><b>{tip.big}</b><span>{tip.small}</span></div>
}

/** A day, read from its own plain record. Nothing here comes from anywhere else. */
export function Day() {
  const now = use((s) => s.now)
  const terms = use((s) => s.terms)
  const on = use((s) => s.settings.record)
  const today = dateOf(now)
  const [date, setDate] = useState(today)
  const [raw, setRaw] = useState<{ text: string; before: string; first: string } | null>(null)
  const setTip = useRef<(t: TipAt | null) => void>(() => {})
  const read = useRef('')
  useEffect(() => {
    let live = true
    // Terminals change many times a second. The page need not.
    const wait = window.setTimeout(() => void app.day(date).then((r) => {
      if (!live) return
      read.current = date
      setRaw(r)
    }), read.current === date ? 700 : 0)
    return () => {
      live = false
      clearTimeout(wait)
    }
  }, [date, now, terms])
  const all = useMemo(() => (raw ? [...readEntries(raw.before), ...readEntries(raw.text)] : []), [raw])
  // The clock here moves in small steps, and the newest line can be ahead of it.
  const day = raw && readDay(date, all, Math.max(now, (all.at(-1)?.at ?? 0) + 1))
  if (!raw || !day) return <div className="day" id="day" />

  /** Names come from what is open now, and are never in the record. An old one is known by when it began. */
  const name = (r: DayRow | string): string => {
    const id = typeof r === 'string' ? r : r.terminal
    const t = terms[id]
    if (t?.agent?.title) return t.agent.title
    const row = typeof r === 'string' ? day.folders.flatMap((f) => f.rows).find((x) => x.terminal === r) : r
    return row ? `Terminal from ${clock(row.segments[0]!.from)}` : 'another terminal'
  }
  const a = axis(day)
  const at = (t: number): number => Math.min(1, Math.max(0, (t - a.from) / (a.to - a.from))) * 100
  const show = (e: { clientX: number; currentTarget: Element }, s: DayRow['segments'][number]): void => {
    const r = e.currentTarget.getBoundingClientRect()
    const slept = s.kind !== 'read' && s.to - s.from - s.awake > 60_000 ? `, ${dur(s.awake)} of it with your Mac awake` : ''
    setTip.current({ x: Math.max(8, (e.clientX || r.left) + 10), y: r.top - 58, big: dur(s.to - s.from), small: `${WORDS[s.kind]}, ${clock(s.from)} to ${s.to >= day.to && date === today ? 'now' : clock(s.to)}${slept}` })
  }
  return (
    <div className="day" id="day">
      <div className="when">
        <button className="btn" data-day="prev" aria-label="The day before" disabled={date <= raw.first} onClick={() => setDate(nextDate(date, -1))}>‹</button>
        <b>{long(date, today)}</b>
        <button className="btn" data-day="next" aria-label="The day after" disabled={date >= today} onClick={() => setDate(nextDate(date, 1))}>›</button>
      </div>
      {day.terminals === 0 ? (
        <>
          <h2>{date === today ? 'Nothing yet today' : 'Nothing happened this day'}</h2>
          <p className="lead">{on ? 'When Claude works in one of your terminals, this page shows when, and how long its work waited for you.' : 'The record is turned off in Settings, so new days stay empty.'}</p>
        </>
      ) : (
        <>
          <h2 data-waited={day.waited}>{day.waited < 60_000 ? 'Finished work hardly waited for you' : `Finished work waited ${dur(day.waited)} for you to read it`}</h2>
          <p className="lead" data-worked={day.worked}>The agents worked for {dur(day.worked)} across {day.terminals} {day.terminals === 1 ? 'terminal' : 'terminals'} in {day.folders.length} {day.folders.length === 1 ? 'folder' : 'folders'}. Blue is the time their work sat unread. Time when your Mac was asleep is not counted, and neither is waiting while it was locked.</p>
          <div className="dk">{(Object.keys(WORDS) as Bar[]).map((k) => <span key={k}><i className={`sg ${k}`} />{WORDS[k]}</span>)}</div>
          <div className="tl" onPointerLeave={() => setTip.current(null)}>
            {day.folders.map((f) => (
              <div className="fold" key={f.folder}>
                <div className="j"><b>{f.folder}</b><span>{f.rows.length > 1 ? `${f.rows.length} terminals, ${f.most > 1 ? `up to ${spell(f.most)} working at once` : 'one working at a time'}` : '1 terminal'}</span></div>
                {f.rows.map((r) => (
                  <div className="fold" key={r.terminal}>
                    <div className="l" title={name(r)}>{name(r)}{r.startedFrom && <small>started from {name(r.startedFrom)}</small>}</div>
                    <div className="tr" style={{ '--n': Math.round((a.to - a.from) / 3_600_000) } as React.CSSProperties}>
                      {r.segments.filter((s) => s.to > a.from && s.from < a.to).map((s) => <button key={s.from} className={`sg ${s.kind}`} style={{ left: `${at(s.from)}%`, width: `${Math.max(0.15, at(s.to) - at(s.from))}%` }} aria-label={`${name(r)}. ${WORDS[s.kind]} for ${dur(s.to - s.from)}, from ${clock(s.from)}`} onPointerMove={(e) => show(e, s)} onFocus={(e) => show({ clientX: 0, currentTarget: e.currentTarget }, s)} onBlur={() => setTip.current(null)} />)}
                    </div>
                  </div>
                ))}
              </div>
            ))}
            <div />
            <div className="ax">{a.ticks.map((t) => <span key={t} style={{ left: `${at(t)}%` }}>{clock(t)}</span>)}</div>
          </div>
        </>
      )}
      <div className="rec">
        <div>
          <h3>The record behind this page</h3>
          <p>It writes itself as you work. It holds the times, the names of your folders, which terminal you started from which, when each one came back, how long it waited and when you moved it off the desk.</p>
          <p>It stays in a plain file on this Mac, one for each day, and is sent nowhere. Your words, your code and the names of your files are left out of it. You can turn it off in Settings.</p>
          {raw.text && <button className="btn" data-day="file" onClick={() => app.showRecord(date)}>Show the file</button>}
        </div>
        <pre tabIndex={0}>{raw.text.trimEnd().split('\n').slice(-200).join('\n') || 'Nothing written this day.'}</pre>
      </div>
      <DayTip tell={(fn) => void (setTip.current = fn)} />
    </div>
  )
}
