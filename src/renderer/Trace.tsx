import { useEffect, useState } from 'react'
import type { CommandRecord } from '../core/protocol'
import type { Request, Trace as Story } from '../core/session'
import { clock, dur } from '../core/turns'
import { Mark } from './Desk'
import { openFile } from './opened'
import { app, use, type Term } from './store'

/** The terminal knows best whether the last request is over. Its file can leave that out. */
const ending = (r: Request, over: boolean): string => (r.how === 'stopped' ? 'You stopped it' : r.how === 'open' && !over ? 'Working on it' : r.last || (r.how === 'failed' ? 'Stopped with an error' : 'Finished'))

/** What was asked, what was done and how it ended, in plain facts from Claude Code's own record. */
export function Trace({ t }: { t: Term }) {
  const [story, setStory] = useState<Story | null | undefined>(undefined)
  const [commands, setCommands] = useState<CommandRecord[] | null>(null)
  const now = use((s) => s.now)
  const agent = !!t.agent
  const at = t.agent?.at
  useEffect(() => {
    let on = true
    const load = (): void => {
      if (agent) void app.trace(t.id).then((x) => on && setStory(x))
      else void app.commands(t.id).then((x) => on && setCommands(x))
    }
    load()
    // Its file is finished a moment after its state changes, and grows while it works.
    const soon = setTimeout(load, 1200)
    const again = setInterval(load, 4000)
    return () => {
      on = false
      clearTimeout(soon)
      clearInterval(again)
    }
  }, [t.id, agent, at, t.running])

  if (!agent) {
    if (!commands) return <div className="trace" />
    return (
      <div className="trace">
        <p className="sum">{commands.length === 0 ? 'Nothing run yet' : `${commands.length} ${commands.length === 1 ? 'command' : 'commands'} in this shell`}</p>
        {commands.toReversed().map((c) => (
          <details key={`${c.at}${c.text}`} open>
            <summary>
              <span>{clock(c.at)}</span>
              <b>{c.text || 'A command'}</b>
              <em>{c.ms === null ? 'running' : c.code ? `failed (${c.code})` : c.ms > 60_000 ? `finished, ${dur(c.ms)}` : 'finished'}</em>
            </summary>
          </details>
        ))}
      </div>
    )
  }
  if (story === undefined) return <div className="trace" />
  const all = story?.requests ?? []
  if (!all.length) return <div className="trace"><p className="sum">Nothing asked yet</p></div>
  const spent = all.reduce((s, r) => s + Math.max(0, (r.end ?? now) - r.at), 0)
  return (
    <div className="trace">
      <p className="sum">{all.length} {all.length === 1 ? 'request' : 'requests'} since {clock(all[0]!.at)}, {dur(spent)} in total, {story!.files} {story!.files === 1 ? 'file' : 'files'} touched</p>
      {all.map((r, i) => {
        const last = i === all.length - 1
        return (
          <details key={r.at} open={last}>
            <summary>
              <span>{clock(r.at)}{r.end && clock(r.end) !== clock(r.at) ? ` to ${clock(r.end)}` : ''}</span>
              <b>{r.ask}</b>
              <em>{dur((r.end ?? now) - r.at)}</em>
            </summary>
            <ol>
              {r.steps.map((s, k) => (
                <li key={k}>
                  {s.text}
                  {s.files && <><br />{s.files.map((f) => <button key={f} data-file={f} onClick={() => void openFile(f.startsWith('/') ? f : `${t.cwd}/${f}`)}>{f}</button>)}</>}
                </li>
              ))}
              <li className="x">{last ? <Mark t={t} /> : <i className="m idle" />}{ending(r, !last || ['back', 'read', 'done'].includes(t.agent!.st))}</li>
            </ol>
          </details>
        )
      })}
    </div>
  )
}
