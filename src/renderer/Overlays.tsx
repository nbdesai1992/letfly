import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onDesk } from '../core/desk'
import { tilde } from '../core/names'
import type { CommandRecord } from '../core/protocol'
import { markOf } from '../core/turns'
import { openTerminal } from './Explorer'
import { doing, Mark } from './Desk'
import { FILE, plainlyShown, type Start, type Workspace } from '../core/workspace'
import type { FolderInfo } from '../main/folders'
import { openFile, saveAllAndQuit, saveThen, shut, stopEditing } from './opened'
import { Reminder } from './Summary'
import { I } from './icons'
import { addFolder, app, askClose, folderInfo, folderSettings, namesIn, get, markUnread, nameOf, newTerminal, removeFolder, say, set, startAll, startMaking, switchEnv, toBackground, toDesk, use, type Menu as MenuState } from './store'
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
      { m: 'set', label: 'Folder Settings…', run: () => void folderSettings(on.path) },
      ...(on.root ? [{ m: 'rm', label: 'Remove Folder from Workspace', run: () => removeFolder(on.path) }] : [])
    ]
  if (on.kind === 'file')
    return [
      { m: 'open', label: 'Open', run: () => void openFile(on.path) },
      { m: 'beside', label: 'Open Beside Terminals', run: () => void openFile(on.path, { beside: true }) },
      { m: 'outside', label: 'Open in Its Own App', run: () => app.openOutside(on.path) },
      null,
      { m: 'term', label: 'Open in Integrated Terminal', icon: I.term, run: () => openTerminal(parent(on.path)) }
    ]
  if (on.kind === 'term') {
    const t = get().terms[on.id]
    const st = t?.agent?.st
    return [
      onDesk(get().desk, on.id) ? { m: 'tbg', label: 'Send to Background', run: () => toBackground(on.id) } : { m: 'tdesk', label: 'Put on Desk', run: () => toDesk(on.id) },
      ...(st === 'read' || st === 'done' ? [{ m: 'tun', label: 'Mark as Unread', run: () => markUnread(on.id) }] : []),
      ...(st === 'back' || st === 'read' || t?.agent?.broke ? [{ m: 'tdone', label: 'Mark as Done', run: () => app.mark(on.id, 'done') }] : []),
      null,
      { m: 'tclose', label: t && ['work', 'ask'].includes(markOf(t)) ? 'Stop and Close' : 'Close Terminal', run: () => askClose(on.id) },
      ...(t?.agent?.approx ? [null, { m: 'about', label: 'Status is approximate. Why?', run: () => set({ sheet: { kind: 'approx' } }) }] : [])
    ]
  }
  return [{ m: 'add', label: 'Add Folder to Workspace…', run: () => void addFolder() }]
}

/** The tools a terminal runs with. Picking another starts it again, with its text and its conversation. */
function EnvMenu({ id, folder }: { id: string; folder: FolderInfo }) {
  const t = use((s) => s.terms[id])
  if (!t) return null
  const a = t.agent
  const busy = a ? ['work', 'ask'].includes(a.st) || !!a.behind : !!t.running
  // It may still have the one from a folder it has since left.
  const here = !t.env?.at || t.env.at === folder.path || !t.env.inside
  const now = here ? (t.env?.id ?? 'login') : ''
  const pick = (to: { env?: string; file?: string | null }): void => {
    set({ menu: null })
    if ((to.env !== undefined && to.env !== now) || (to.file !== undefined && to.file !== t.settingsFile)) void switchEnv(id, to)
  }
  return (
    <>
      <h4>Environment for this terminal</h4>
      {!here && <button role="menuitemradio" aria-checked disabled>{t.env!.label} from {nameOf(t.env!.at!)}</button>}
      {folder.envs.map((e) => <button key={e.id} role="menuitemradio" aria-checked={e.id === now} data-pe={e.label} disabled={busy} onClick={() => pick({ env: e.id })}>{e.label}</button>)}
      {(folder.files.length > 0 || t.settingsFile) && (
        <>
          <h4>Settings file</h4>
          {folder.files.map((f) => <button key={f} role="menuitemradio" aria-checked={f === t.settingsFile} data-pf={f} title={folder.vars[f]?.names.join(', ')} disabled={busy} onClick={() => pick({ file: f })}>{f}</button>)}
          <button role="menuitemradio" aria-checked={!t.settingsFile} data-pf="None" disabled={busy} onClick={() => pick({ file: null })}>None</button>
        </>
      )}
      <p>{busy ? (a && !['work', 'ask'].includes(a.st) ? 'Something Claude started here is still running. You can change this once it has ended.' : 'It is busy. You can change this when it comes back.') : a?.approx ? 'It starts again in the one you pick, with a new conversation. Letfly cannot tell which one this is.' : a ? 'It starts again in the one you pick and keeps the conversation.' : 'The shell starts again in the one you pick.'}</p>
      <hr />
      <button data-m="set" onClick={() => (set({ menu: null }), void folderSettings(folder.path))}>Settings for {nameOf(folder.path)}</button>
    </>
  )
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
    <div className={menu.on.kind === 'env' ? 'menu envs' : 'menu ctx'} id="menu" role="menu" ref={box}
      onKeyDown={(e) => {
        const all = [...box.current!.querySelectorAll('button')]
        const i = all.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'Escape') set({ menu: null })
        else if (e.key === 'ArrowDown') all[(i + 1) % all.length]?.focus()
        else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length]?.focus()
        else return
        e.preventDefault()
      }}>
      {menu.on.kind === 'env' ? <EnvMenu id={menu.on.id} folder={menu.on.folder} /> : itemsFor(menu.on).map((it, i) => (it ? <button key={it.m} role="menuitem" data-m={it.m} onClick={() => (set({ menu: null }), it.run())}>{it.label}{it.icon}</button> : <hr key={i} />))}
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
  const [offers, setOffers] = useState<FolderInfo | null>(null)
  // Null until you choose, which means whatever the folder usually uses.
  const [env, setEnv] = useState<string | null>(null)
  const [file, setFile] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus(), [])
  useEffect(() => {
    let on = true
    void folderInfo(folder).then((i) => on && setOffers(i))
    return () => void (on = false)
  }, [folder])
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), set({ sheet: null }), void newTerminal({ cwd: folder, claude, message, ...(env !== null ? { env } : {}), ...(file !== null ? { file: file === 'None' ? null : file } : {}) }))}>
      <h2>New terminal</h2>
      <label>Folder
        <select id="nf" value={folder} onChange={(e) => {
          // What was chosen belonged to the other folder.
          setFolder(e.target.value)
          setEnv(null)
          setFile(null)
        }}>{folders.map((p) => <option key={p} value={p}>{tilde(p, home)}</option>)}</select>
      </label>
      <fieldset>
        <label className="ck"><input type="radio" name="nk" value="c" checked={claude} onChange={() => setClaude(true)} />Claude Code</label>
        <label className="ck"><input type="radio" name="nk" value="s" checked={!claude} onChange={() => setClaude(false)} />Plain shell</label>
      </fieldset>
      {offers && (offers.envs.length > 1 || offers.files.length > 0) && (
        <div className="two2">
          <label>Environment
            <select id="ne" value={env ?? offers.usual.id} onChange={(e) => setEnv(e.target.value)}>{offers.envs.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
          </label>
          <label>Settings file
            <select id="ns" value={file ?? (offers.asks ? 'None' : (offers.workspace.settingsFile ?? 'None'))} onChange={(e) => setFile(e.target.value)}>{[...offers.files, 'None'].map((x) => <option key={x}>{x}</option>)}</select>
          </label>
        </div>
      )}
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

/** A folder's own settings, saved in the folder. */
function FolderSettings({ path }: { path: string }) {
  const home = use((s) => s.home)
  const [info, setInfo] = useState<FolderInfo | null>(null)
  const [w, setW] = useState<Workspace | null>(null)
  const [own, setOwn] = useState('')
  useEffect(() => {
    void folderInfo(path).then((i) => (setInfo(i), setW({ ...i.workspace, environment: i.workspace.environment ?? i.usual.label })))
  }, [path])
  if (!info || !w) return null
  const starts: Start[] = [...info.ideas, ...info.workspace.start.filter((s) => !info.ideas.some((x) => x.run === s.run)), ...w.start.filter((s) => ![...info.ideas, ...info.workspace.start].some((x) => x.run === s.run))]
  const flip = (s: Start): void => setW({ ...w, start: w.start.some((x) => x.run === s.run) ? w.start.filter((x) => x.run !== s.run) : [...w.start, s] })
  const send = async (): Promise<void> => {
    try {
      const i = await app.saveWorkspace(info.path, w)
      set({ sheet: null, folders: { ...get().folders, [i.path]: i } })
    } catch (e) {
      say(inWords(e, 'The settings could not be saved in this folder.'))
    }
  }
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), void send())}>
      <h2>Settings for {nameOf(info.path)}</h2>
      <div className="two2">
        <label>Environment for new terminals
          <select id="fe" value={w.environment ?? info.usual.label} onChange={(e) => setW({ ...w, environment: e.target.value })}>{[...new Set([...info.envs.map((x) => x.label), ...(w.environment ? [w.environment] : [])])].map((x) => <option key={x}>{x}</option>)}</select>
        </label>
        <label>Settings file
          <select id="ff" value={w.settingsFile ?? 'None'} onChange={(e) => setW({ ...w, settingsFile: e.target.value === 'None' ? null : e.target.value })}>{[...new Set([...info.files, ...(w.settingsFile ? [w.settingsFile] : []), 'None'])].map((x) => <option key={x}>{x}</option>)}</select>
        </label>
      </div>
      <fieldset>Open with this folder
        {starts.map((s) => <label className="ck" key={s.run}><input type="checkbox" data-s={s.run} checked={w.start.some((x) => x.run === s.run)} onChange={() => flip(s)} />{s.name} <code>{plainlyShown(s.run)}</code></label>)}
        <span className="ck">
          <input type="text" id="fo" aria-label="Another command" placeholder="Another command" value={own} onChange={(e) => setOwn(e.target.value)} onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (!own.trim()) return
            flip({ name: own.trim().slice(0, 40), run: own.trim() })
            setOwn('')
          }} />
          <button type="button" className="btn" disabled={!own.trim()} onClick={() => (flip({ name: own.trim().slice(0, 40), run: own.trim() }), setOwn(''))}>Add</button>
        </span>
      </fieldset>
      <p>Saved in {FILE}, so it travels with the folder. {tilde(info.path, home)}</p>
      <div className="btns">
        <button type="button" className="btn left" id="fj" onClick={() => (set({ sheet: null }), void openFile(`${info.path}/${FILE}`))}>Open the file</button>
        <button type="button" className="btn" data-x onClick={() => set({ sheet: null })}>Cancel</button>
        <button className="btn hi">Save</button>
      </div>
    </form>
  )
}

/** Before anything from a folder's settings runs, or its own programs are used. The commands are shown exactly. */
function AskFolder({ path, info, run }: { path: string; info: FolderInfo; run: boolean }) {
  const w = info.workspace
  const names = namesIn(info)
  const never = (w.settingsFile && info.vars[w.settingsFile]?.left) || []
  const no = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLPreElement>(null)
  // A long command could hide its end below the edge. A yes is only for what has been on screen.
  const [seen, setSeen] = useState(false)
  const look = (): void => {
    const b = list.current
    if (!b || b.scrollTop + b.clientHeight >= b.scrollHeight - 4) setSeen(true)
  }
  useEffect(() => {
    no.current?.focus()
    look()
  }, [])
  const yes = async (): Promise<void> => {
    set({ sheet: null })
    try {
      const i = await app.agree(path, w, names)
      set({ folders: { ...get().folders, [i.path]: i } })
      // What was on screen, not what the file says by now.
      if (run) await startAll(path, w)
    } catch (e) {
      say(inWords(e, 'Nothing was started.'))
    }
  }
  return (
    <form className="sheet" id="sheet" data-ask={path} onSubmit={(e) => (e.preventDefault(), void yes())}>
      <h2>{nameOf(path)} comes with settings</h2>
      <p>{w.start.length ? `They ask Letfly to run ${w.start.length === 1 ? 'this command' : `these ${w.start.length} commands`} when the folder is opened.` : 'They choose how new terminals in this folder start.'} If someone else made this folder, read {w.start.length ? 'them' : 'this'} first.</p>
      {w.start.length > 0 && <pre className="cmds" ref={list} onScroll={look} tabIndex={0}>{w.start.map((s) => plainlyShown(s.run)).join('\n')}</pre>}
      {w.environment && <p>New terminals would use <b>{plainlyShown(w.environment)}</b>.</p>}
      {w.settingsFile && <p>New terminals would get {names.length ? <>these from <b>{w.settingsFile}</b>: {names.map((x, k) => <Fragment key={x}>{k > 0 && ', '}<code>{x}</code></Fragment>)}</> : <>nothing yet from <b>{w.settingsFile}</b></>}.</p>}
      {never.length > 0 && <p>{never.join(', ')} {never.length === 1 ? 'is' : 'are'} also in it, and left out, since {never.length === 1 ? 'it changes' : 'they change'} how programs run.</p>}
      <p>{!run && w.start.length > 0 && 'The commands run the next time the folder is added. '}Your answer covers exactly this. If any of it changes, you are asked again.</p>
      <div className="btns">
        <button type="button" className="btn left" data-change onClick={() => set({ sheet: { kind: 'folder', path } })}>Change them</button>
        <button type="button" ref={no} className="btn" data-x onClick={() => (app.decline(path, w, names), set({ sheet: null }))}>Not now</button>
        <button className="btn hi" data-yes disabled={!seen}>{!seen ? 'Scroll to the end first' : w.start.length && run ? 'Allow and run' : 'Allow'}</button>
      </div>
    </form>
  )
}

/** You typed something in a file and are closing it. */
function Unsaved({ path, stay }: { path: string; stay?: boolean }) {
  const box = useRef<HTMLButtonElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => {
      e.preventDefault()
      set({ sheet: null })
      void saveThen(path, () => stay || shut(path, true))
    }}>
      <h2>Save your changes to {nameOf(path)}?</h2>
      <p>Without saving, what you typed is lost.</p>
      <div className="btns">
        <button type="button" className="btn left" data-lose onClick={() => (set({ sheet: null }), stay ? stopEditing(path, true) : shut(path, true))}>Do not save</button>
        <button type="button" className="btn" data-x onClick={() => set({ sheet: null })}>Cancel</button>
        <button className="btn hi" ref={box}>Save</button>
      </div>
    </form>
  )
}

/** Quitting, with words that are not saved. */
function Quit({ files }: { files: string[] }) {
  const box = useRef<HTMLButtonElement>(null)
  useEffect(() => box.current?.focus(), [])
  // However this closes, unless something was chosen, the answer is not to quit.
  const chosen = useRef(false)
  useEffect(() => () => void (chosen.current || app.quitLater()), [])
  return (
    <form className="sheet" id="sheet" onSubmit={(e) => {
      e.preventDefault()
      chosen.current = true
      set({ sheet: null })
      void saveAllAndQuit(files)
    }}>
      <h2>Save your changes before quitting?</h2>
      <ul>{files.map((f) => <li key={f}>{nameOf(f)}</li>)}</ul>
      <p>Without saving, what you typed is lost. Your terminals keep running either way.</p>
      <div className="btns">
        <button type="button" className="btn left" data-lose onClick={() => app.quitNow()}>Quit without saving</button>
        <button type="button" className="btn" data-x onClick={() => set({ sheet: null })}>Cancel</button>
        <button className="btn hi" ref={box}>Save and quit</button>
      </div>
    </form>
  )
}

const inWords = (e: unknown, or: string): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : or)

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
      <label className="ck"><input type="checkbox" id="s-notify" checked={s.notify} onChange={(e) => change({ notify: e.target.checked })} /><span>Notify me when a terminal needs me<br /><small>Only while you are in another app.</small></span></label>
      <label className="ck"><input type="checkbox" id="s-badge" checked={s.badge} onChange={(e) => change({ badge: e.target.checked })} /><span>Count what is new on the Dock icon</span></label>
      <label className="ck"><input type="checkbox" id="s-record" checked={s.record} onChange={(e) => change({ record: e.target.checked })} /><span>Keep the record behind the Day page<br /><small>Times and folder names, in a file on this Mac. Never what you type.</small></span></label>
      <label className="ck"><input type="checkbox" id="s-updates" checked={s.updates} onChange={(e) => change({ updates: e.target.checked })} /><span>Look for new versions once a day<br /><small>Asks GitHub, and sends nothing about you. You choose when to restart.</small></span></label>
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
  else if (sheet.kind === 'folder') body = <FolderSettings path={sheet.path} />
  else if (sheet.kind === 'ask') body = <AskFolder key={sheet.path} path={sheet.path} info={sheet.info} run={sheet.run} />
  else if (sheet.kind === 'unsaved') body = <Unsaved path={sheet.path} stay={sheet.stay} />
  else if (sheet.kind === 'quit') body = <Quit files={sheet.files} />
  else if (sheet.kind === 'link') body = <Confirm title="This link goes somewhere else" yes="Open it anyway" run={() => app.openLink(sheet.url)} body={<p>It says <b>{sheet.shown}</b>, and goes to <b>{sheet.host}</b>.</p>} />
  else if (sheet.kind === 'close') {
    const t = terms[sheet.id]
    if (t)
      body = (
        <Confirm title={`Close ${nameOf(t.cwd)}?`} yes="Stop and Close" run={() => app.closeTerm(sheet.id)}
          body={<p>{t.agent ? `Claude is ${t.agent.st === 'work' ? 'still working' : t.agent.st === 'ask' ? 'waiting for you' : 'open'} here, and closing the terminal ends the session${t.agent.behind ? ' and what it left running' : ''}. The conversation is kept, and claude --resume opens it again.` : `${t.running} is still running, and closing the terminal stops it.`}</p>} />
      )
  } else if (sheet.kind === 'approx')
    body = (
      <form className="sheet" id="sheet" onSubmit={(e) => (e.preventDefault(), set({ sheet: null }))}>
        <h2>Status is approximate here</h2>
        <p>Claude Code usually tells Letfly when it starts, finishes or needs you. In this session it does not, most likely because a company policy or a setting turns hooks off.</p>
        <p>Letfly is going by the window title and the bell instead. It can tell working from finished, but not when Claude needs you.</p>
        <div className="btns"><button className="btn hi">OK</button></div>
      </form>
    )
  else if (sheet.kind === 'restart') {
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

/** Point at any terminal to be reminded what it is about, without opening it. */
export function Card() {
  const [at, setAt] = useState<{ id: string; x: number; y: number; below: boolean } | null>(null)
  const [last, setLast] = useState<CommandRecord[]>([])
  const t = use((s) => (at ? s.terms[at.id] : undefined))
  const home = use((s) => s.home)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer = 0
    let over: HTMLElement | null = null
    const hide = (): void => {
      clearTimeout(timer)
      over = null
      setAt(null)
    }
    const show = (el: HTMLElement): void => {
      const id = el.dataset.id ?? el.dataset.open
      const s = get()
      if (!id || !s.terms[id] || !el.isConnected || s.drag || s.menu || s.sheet) return
      const r = el.getBoundingClientRect()
      const bar = !!el.closest('.strip')
      setLast([])
      if (!s.terms[id].agent) void app.commands(id).then((c) => setLast(c.slice(-3)))
      setAt({ id, x: bar ? r.left : (document.getElementById('side')?.getBoundingClientRect().right ?? r.right) + 8, y: bar ? r.bottom + 9 : r.top - 6, below: bar })
    }
    const point = (e: PointerEvent): void => {
      const el = (e.target as HTMLElement).closest?.<HTMLElement>('.row, .mk, .strip [data-open]') ?? null
      if (el === over) return
      hide()
      over = el
      if (el) timer = window.setTimeout(() => show(el), 350)
    }
    const focus = (e: FocusEvent): void => {
      const el = e.target as HTMLElement
      if (el.matches?.('.row:focus-visible')) show(el)
    }
    document.addEventListener('pointerover', point)
    document.addEventListener('focusin', focus)
    for (const k of ['pointerdown', 'contextmenu', 'keydown'] as const) document.addEventListener(k, hide, true)
    return () => {
      hide()
      document.removeEventListener('pointerover', point)
      document.removeEventListener('focusin', focus)
      for (const k of ['pointerdown', 'contextmenu', 'keydown'] as const) document.removeEventListener(k, hide, true)
    }
  }, [])
  useLayoutEffect(() => {
    const b = box.current
    if (!b || !at) return
    b.style.left = `${Math.min(at.x, innerWidth - b.offsetWidth - (at.below ? 26 : 8))}px`
    b.style.top = `${Math.max(8, Math.min(at.y, innerHeight - b.offsetHeight - 10))}px`
  }, [at, t, last])
  if (!at || !t) return null
  return <div className="card" id="card" ref={box}><Reminder t={t} where={tilde(t.cwd, home)} last={last} /></div>
}
