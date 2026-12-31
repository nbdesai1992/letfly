import { useEffect, useRef, useState } from 'react'
import { iconFor, join, litFolder, rowFor } from '../core/tree'
import { status } from '../core/turns'
import type { Letter } from '../core/files'
import { doing, Mark } from './Desk'
import { lettersSoon, openFile, useLetters } from './opened'
import { FILE, I } from './icons'
import { addFolder, finishMaking, get, inOrder, look, nameOf, newTerminal, set, startMaking, toggle, use } from './store'
import { baseName } from '../core/tree'

const level = (l: number) => ({ '--l': l }) as React.CSSProperties
export const openTerminal = (dir: string): void => void newTerminal({ cwd: dir, from: `[data-dir="${CSS.escape(dir)}"]` })

const Tool = ({ label, icon, onClick, ...rest }: { label: string; icon: React.ReactNode; onClick: () => void } & Record<`data-${string}`, string>) => (
  <button className="ib" data-tt={label} aria-label={label} onClick={onClick} {...rest}>{icon}</button>
)

function Making({ l }: { l: number }) {
  const m = use((s) => s.making)!
  const [name, setName] = useState('')
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <>
      <form className="mkin" id="mkin" style={level(l)} onSubmit={(e) => (e.preventDefault(), void finishMaking(name))}>
        <i className="tw">{m.folder ? I.right : FILE[iconFor(name)]}</i>
        <input ref={box} id="mkn" aria-label={m.folder ? 'Folder name' : 'File name'} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), m.error && set({ making: { ...m, error: null } }))}
          onKeyDown={(e) => e.key === 'Escape' && set({ making: null })} onBlur={() => get().making === m && set({ making: null })} />
      </form>
      {m.error && <div className="why" style={level(l)} role="alert">{m.error}</div>}
    </>
  )
}

/** Which terminals show on which row. Worked out once for the whole tree. */
let made: { terms: unknown; open: unknown; roots: unknown; desk: unknown; at: Map<string, string[]> } | null = null
function termsAt(s: ReturnType<typeof get>, path: string): string[] | undefined {
  if (!made || made.terms !== s.terms || made.open !== s.open || made.roots !== s.roots || made.desk !== s.desk) {
    const at = new Map<string, string[]>()
    for (const t of inOrder(s)) {
      const row = rowFor(s.terms[t.id]!.cwd, s.roots, s.open)
      if (row) at.set(row, [...(at.get(row) ?? []), t.id])
    }
    made = { terms: s.terms, open: s.open, roots: s.roots, desk: s.desk, at }
  }
  return made.at.get(path)
}

function Marks({ path }: { path: string }) {
  const ids = use((s) => termsAt(s, path))
  const terms = use((s) => s.terms)
  return ids?.slice(0, 5).map((id) => {
    const t = terms[id]
    return t && <button key={id} className="mk" data-open={id} aria-label={`${nameOf(t.cwd)}, ${doing(get(), id)}. ${status(t, Date.now())}`} onClick={() => look(id)}><Mark t={t} /></button>
  })
}

function Folder({ path, name, l }: { path: string; name: string; l: number }) {
  const open = use((s) => s.open.includes(path))
  const on = use((s) => s.sel?.path === path)
  const aim = use((s) => s.menu?.on.kind === 'folder' && s.menu.on.path === path)
  const flash = use((s) => s.flash === path)
  const list = use((s) => s.entries[path])
  const making = use((s) => s.making?.dir === path)
  const lit = use((s) => litFolder(s.sel?.path ?? null, !!s.sel?.dir, !!s.sel && s.open.includes(s.sel.path)) === path)
  const root = l === 0
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (flash) row.current?.scrollIntoView({ block: 'nearest' })
  }, [flash])
  return (
    <>
      <div ref={row} className={`fr${root ? ' root' : ''}${on ? ' on' : ''}${aim ? ' aim' : ''}${flash ? ' flash' : ''}`} data-dir={path} style={level(l)}>
        <button data-tog={path} aria-expanded={open} title={path} onClick={() => toggle(path)}>
          <i className="tw">{open ? I.down : I.right}</i>
          <span>{name}</span>
        </button>
        <span className="ic">
          {root && <Tool label="New File…" icon={I.newFile} data-nf={path} onClick={() => startMaking(false, path)} />}
          {root && <Tool label="New Folder…" icon={I.newFolder} data-nd={path} onClick={() => startMaking(true, path)} />}
          <Tool label="Open in Integrated Terminal" icon={I.term} data-term={path} onClick={() => openTerminal(path)} />
        </span>
        <Marks path={path} />
      </div>
      {open && (
        <div className={`kids${lit ? ' act' : ''}`} style={level(l)}>
          {making && <Making l={l + 1} />}
          {list === 'error' && <div className="why" style={level(l + 1)}>This folder cannot be read.</div>}
          {Array.isArray(list) && list.map((e) => (e.dir ? <Folder key={e.name} path={join(path, e.name)} name={e.name} l={l + 1} /> : <File key={e.name} path={join(path, e.name)} name={e.name} l={l + 1} />))}
        </div>
      )}
    </>
  )
}

const MEANS: Record<Letter, string> = { M: 'Changed', U: 'New', A: 'New', D: 'Deleted', R: 'Renamed', C: 'In conflict' }
/** git's letters where there is git. Elsewhere, what an agent wrote that you have not opened. */
function useLetter(path: string): Letter | undefined {
  const l = useLetters()
  const isNew = use((s) => s.touched[path])
  return l.files[path] ?? (isNew !== undefined && l.plain.some((r) => path.startsWith(`${r}/`)) ? (isNew ? 'U' : 'M') : undefined)
}

function File({ path, name, l }: { path: string; name: string; l: number }) {
  const letter = useLetter(path)
  const on = use((s) => s.sel?.path === path || (s.view === 'files' && s.tab === path))
  const aim = use((s) => s.menu?.on.kind === 'file' && s.menu.on.path === path)
  return (
    <button className={`f${on ? ' on' : ''}${aim ? ' aim' : ''}`} data-file={path} style={level(l)} title={path}
      onClick={() => void openFile(path)}>
      <i className="tw">{FILE[iconFor(name)]}</i>
      <span>{name}</span>
      {letter && <em className={`g${letter}`} title={MEANS[letter]}>{letter}</em>}
    </button>
  )
}

export function Explorer() {
  const roots = use((s) => s.roots)
  const touched = use((s) => s.touched)
  useEffect(() => lettersSoon(10), [roots, touched])
  return (
    <div className="ex" id="ex">
      <div className="sh">
        <b>Explorer</b>
        <span />
        {roots.length > 0 && <Tool label="New File…" icon={I.newFile} data-nf="" onClick={() => startMaking(false)} />}
        {roots.length > 0 && <Tool label="New Folder…" icon={I.newFolder} data-nd="" onClick={() => startMaking(true)} />}
        <button className="ib" id="addf" data-tt="Add Folder to Workspace…" aria-label="Add Folder to Workspace" onClick={() => void addFolder()}>{I.add}</button>
      </div>
      <div className="tree" role="tree">
        {roots.map((p) => <Folder key={p} path={p} name={baseName(p) || p} l={0} />)}
        {!roots.length && (
          <div className="btnrow">
            No folder is open yet.
            <button className="btn" id="addf2" onClick={() => void addFolder()}>Add Folder to Workspace…</button>
          </div>
        )}
      </div>
    </div>
  )
}
