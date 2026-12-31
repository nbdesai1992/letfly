import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onDesk } from '../core/desk'
import { tilde } from '../core/names'
import { openTerminal } from './Explorer'
import { Mark, doing } from './Desk'
import { I } from './icons'
import { addFolder, app, askClose, get, nameOf, newTerminal, removeFolder, set, startMaking, toBackground, toDesk, use, type Menu as MenuState } from './store'
import { parent } from '../core/tree'

type Item = { m: string; label: string; icon?: React.ReactNode; run: () => void } | null

function itemsFor(on: MenuState['on']): Item[] {
  if (on.kind === 'folder')
    return [
      { m: 'term', label: 'Open in Integrated Terminal', icon: I.term, run: () => openTerminal(on.path) },
      null,
      { m: 'nf', label: 'New File…', run: () => startMaking(false, on.path) },
      { m: 'nd', label: 'New Folder…', run: () => startMaking(true, on.path) },
      null,
      { m: 'add', label: 'Add Folder to Workspace…', run: () => void addFolder() },
      ...(on.root ? [{ m: 'rm', label: 'Remove Folder from Workspace', run: () => removeFolder(on.path) }] : [])
    ]
  if (on.kind === 'file')
    return [
      { m: 'open', label: 'Open', run: () => app.openOutside(on.path) },
      null,
      { m: 'term', label: 'Open in Integrated Terminal', icon: I.term, run: () => openTerminal(parent(on.path)) }
    ]
  if (on.kind === 'term')
    return [
      onDesk(get().desk, on.id) ? { m: 'tbg', label: 'Send to Background', run: () => toBackground(on.id) } : { m: 'tdesk', label: 'Put on Desk', run: () => toDesk(on.id) },
      null,
      { m: 'tclose', label: 'Close Terminal', run: () => askClose(on.id) }
    ]
  return [{ m: 'add', label: 'Add Folder to Workspace…', run: () => void addFolder() }]
}

export function Menu() {
  const menu = use((s) => s.menu)
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const b = box.current
    if (!b || !menu) return
    b.style.left = `${Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, menu.x))}px`
    b.style.top = `${menu.y + b.offsetHeight > innerHeight - 8 ? Math.max(8, menu.y - b.offsetHeight) : menu.y + 2}px`
    b.querySelector('button')?.focus({ preventScroll: true })
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) set({ menu: null })
    }
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', away)
    return () => (document.removeEventListener('pointerdown', away, true), window.removeEventListener('blur', away))
  }, [menu])
  if (!menu) return null
  return (
    <div className="menu ctx" id="menu" role="menu" ref={box}
      onKeyDown={(e) => {
        const all = [...box.current!.querySelectorAll('button')]
        const i = all.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'Escape') set({ menu: null })
        else if (e.key === 'ArrowDown') all[(i + 1) % all.length]?.focus()
        else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length]?.focus()
        else return
        e.preventDefault()
      }}>
      {itemsFor(menu.on).map((it, i) => (it ? <button key={it.m} role="menuitem" data-m={it.m} onClick={() => (set({ menu: null }), it.run())}>{it.label}{it.icon}</button> : <hr key={i} />))}
    </div>
  )
}

/** Right click, or the menu key, on anything that has a menu. */
export function listenForMenus(): void {
  document.addEventListener('contextmenu', (e) => {
    const el = e.target as HTMLElement
    if (el.closest('.screen, input, textarea')) return
    const dir = el.closest<HTMLElement>('[data-dir]')
    const file = el.closest<HTMLElement>('#ex [data-file]')
    const term = el.closest<HTMLElement>('.row, .ph')
    const ex = el.closest<HTMLElement>('#ex')
    const hit = dir ?? file ?? term ?? ex
    e.preventDefault()
    if (!hit) return
    const b = hit.getBoundingClientRect()
    const at = { x: e.clientX || b.left + 40, y: e.clientY || b.bottom }
    if (dir) set({ sel: { path: dir.dataset.dir!, dir: true }, menu: { ...at, on: { kind: 'folder', path: dir.dataset.dir!, root: get().roots.includes(dir.dataset.dir!) } } })
    else if (file) set({ menu: { ...at, on: { kind: 'file', path: file.dataset.file! } } })
    else if (term) set({ menu: { ...at, on: { kind: 'term', id: term.dataset.id! } } })
    else set({ menu: { ...at, on: { kind: 'empty' } } })
  })
}

// ------------------------------------------------------------------ sheets

function NewTerminal({ cwd }: { cwd: string }) {
  const roots = use((s) => s.roots)
  const home = use((s) => s.home)
  const folders = [...new Set([cwd, ...roots, home])]
  const [folder, setFolder] = useState(cwd)
  const [claude, setClaude] = useState(true)
  const [message, setMessage] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), set({ sheet: null }), void newTerminal({ cwd: folder, claude, message }))}>
      <h2>New terminal</h2>
      <label>Folder
        <select id="nf" value={folder} onChange={(e) => setFolder(e.target.value)}>{folders.map((p) => <option key={p} value={p}>{tilde(p, home)}</option>)}</select>
      </label>
      <fieldset>
        <label className="ck"><input type="radio" name="nk" value="c" checked={claude} onChange={() => setClaude(true)} />Claude Code</label>
        <label className="ck"><input type="radio" name="nk" value="s" checked={!claude} onChange={() => setClaude(false)} />Plain shell</label>
      </fieldset>
      {claude && (
        <label id="nml">First message, if you want one
          <textarea ref={box} id="nm" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.metaKey && e.currentTarget.form?.requestSubmit()} />
        </label>
      )}
      <div className="btns">
        <button type="button" className="btn" data-x onClick={() => set({ sheet: null })}>Cancel</button>
        <button className="btn hi">Start</button>
      </div>
    </form>
  )
}

function SettingsSheet() {
  const s = use((x) => x.settings)
  const shells = use((x) => x.shells)
  const change = (p: Partial<typeof s>): void => set({ settings: { ...get().settings, ...p } })
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), set({ sheet: null }))}>
      <h2>Settings</h2>
      <div className="two2">
        <label>Text size
          <input type="number" id="s-font" min={9} max={28} step={0.5} value={s.fontSize} onChange={(e) => e.target.valueAsNumber >= 9 && change({ fontSize: Math.min(28, e.target.valueAsNumber) })} />
        </label>
        <label>Shell for new terminals
          <select id="s-shell" value={s.shell} onChange={(e) => change({ shell: e.target.value })}>
            <option value="">The one this Mac uses</option>
            {shells.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>
      <label className="ck"><input type="checkbox" id="s-meta" checked={s.optionIsMeta} onChange={(e) => change({ optionIsMeta: e.target.checked })} /><span>Option works as Meta<br /><small>Turn this off to type accents and symbols with Option.</small></span></label>
      <div className="btns"><button className="btn hi">Done</button></div>
    </form>
  )
}

function Confirm({ title, body, yes, run }: { title: string; body: React.ReactNode; yes: string; run: () => void }) {
  const box = useRef<HTMLButtonElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), set({ sheet: null }), run())}>
      <h2>{title}</h2>
      {body}
      <div className="btns">
        <button type="button" ref={box} className="btn" data-x onClick={() => set({ sheet: null })}>Cancel</button>
        <button className="btn hi">{yes}</button>
      </div>
    </form>
  )
}

export function Sheet() {
  const sheet = use((s) => s.sheet)
  const terms = use((s) => s.terms)
  const silent = use((s) => s.silent)
  if (!sheet) return null
  let body: React.ReactNode = null
  if (sheet.kind === 'new') body = <NewTerminal cwd={sheet.cwd} />
  else if (sheet.kind === 'settings') body = <SettingsSheet />
  else if (sheet.kind === 'close') {
    const t = terms[sheet.id]
    if (t) body = <Confirm title={`Close ${nameOf(t.cwd)}?`} body={<p>{t.running} is still running, and closing the terminal stops it.</p>} yes="Stop and Close" run={() => app.closeTerm(sheet.id)} />
  } else if (sheet.kind === 'restart') {
    const all = (silent[sheet.id] ?? []).filter((id) => terms[id])
    if (all.length)
      body = (
        <Confirm title={all.length === 1 ? 'Restart this terminal?' : `Restart these ${all.length} terminals?`} yes="Restart" run={() => app.restartTerms(sheet.id)}
          body={<><p>{all.length === 1 ? 'It has' : 'They share a process that has'} stopped answering. It may recover if you wait. Restarting stops whatever {all.length === 1 ? 'it was' : 'they were'} running. The {all.length === 1 ? 'folder and text come' : 'folders and text come'} back.</p>{all.length > 1 && <ul>{all.map((id) => <li key={id}>{nameOf(terms[id]!.cwd)}</li>)}</ul>}</>} />
      )
  } else
    body = (
      <Confirm title={sheet.ids.length === 1 ? 'Close this idle shell?' : `Close these ${sheet.ids.length} idle shells?`}
        body={<ul>{sheet.ids.map((id) => terms[id] && <li key={id}>{nameOf(terms[id]!.cwd)}</li>)}</ul>} yes="Close"
        // Someone may have started something in one of them since the list was shown.
        run={() => sheet.ids.forEach((id) => get().terms[id] && !get().terms[id]!.running && app.closeTerm(id))} />
    )
  return (
    <div className="shade" id="shade" onPointerDown={(e) => e.target === e.currentTarget && set({ sheet: null })} onKeyDown={(e) => e.key === 'Escape' && set({ sheet: null })}>
      {body}
    </div>
  )
}

export function Ghost() {
  const drag = use((s) => s.drag)
  const t = use((s) => (s.drag ? s.terms[s.drag.id] : undefined))
  const what = use((s) => (s.drag ? doing(s, s.drag.id) : ''))
  if (!drag || !t) return null
  return <div className="ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}><Mark t={t} />{nameOf(t.cwd)}<span>{what}</span></div>
}

/** Short labels for icons, shown as soon as you point at them. */
export function Tip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const over = (e: PointerEvent): void => {
      const b = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tt]')
      if (!b || get().menu || get().drag) return setTip(null)
      const r = b.getBoundingClientRect()
      setTip(b.closest('.rail') ? { text: b.dataset.tt!, x: r.right + 6, y: r.top + 4 } : { text: b.dataset.tt!, x: r.left - 8, y: r.bottom + 5 })
    }
    const off = (): void => setTip(null)
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', off, true)
    document.addEventListener('keydown', off, true)
    return () => (document.removeEventListener('pointerover', over), document.removeEventListener('pointerdown', off, true), document.removeEventListener('keydown', off, true))
  }, [])
  useLayoutEffect(() => {
    const b = box.current
    if (b && tip) b.style.left = `${Math.max(8, Math.min(tip.x, innerWidth - b.offsetWidth - 8))}px`
  }, [tip])
  return tip ? <div className="tip" id="tip" ref={box} style={{ left: tip.x, top: tip.y }}>{tip.text}</div> : null
}
