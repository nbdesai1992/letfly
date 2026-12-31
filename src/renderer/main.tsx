import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './style.css'
import { commandFor } from '../core/keys'
import { inWords } from '../core/say'
import { startDragging } from './drag'
import { Stage } from './Desk'
import { askQuit, openFile, save, shut, startFiles } from './opened'
import { Explorer } from './Explorer'
import { Card, Ghost, listenForMenus, Menu, Sheet, Tip } from './Overlays'
import { pretendFront, pretendIdle, startWatching } from './eyes'
import { Bar, Next, Rail, Terms } from './Side'
import { app, begin, get, look, newTerminal, onCloseTab, onNewFile, onQuit, onSave, openWith, run, set, subscribe, toBackground, toDesk, use } from './store'
import { startViews, syncViews, views } from './views'

function App() {
  const side = use((s) => s.side)
  const full = use((s) => s.full)
  const note = use((s) => s.note)
  const { update, later, version } = { update: use((s) => s.update), later: use((s) => s.later), version: use((s) => s.version) }
  return (
    <div className={`win${side ? '' : ' noside'}${full ? ' full' : ''}`} id="win">
      <Bar />
      <div className="main">
        <Rail />
        {side && <aside className="side" id="side"><Next />{side === 'terms' ? <Terms /> : <Explorer />}</aside>}
        <Stage />
      </div>
      <Sheet />
      <Menu />
      <Ghost />
      <Tip />
      <Card />
      {!note && update.at === 'ready' && !later && (
        <div className="note" role="status" id="update">
          {inWords(update, version)}
          <button className="btn hi" onClick={() => app.restartToUpdate()}>Restart</button>
          <button className="link" onClick={() => set({ later: true })}>Later</button>
        </div>
      )}
      {note && <div className="note" role="status">{note}<button className="link" onClick={() => set({ note: null })}>OK</button></div>}
    </div>
  )
}

const clear = (id: string): void => {
  views.get(id)?.term.clear()
  app.clearTerm(id)
}

window.addEventListener('keydown', (e) => {
  const c = commandFor({ code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey })
  if (!c) return
  // In a file, find and the like belong to the editor.
  if ((e.target as HTMLElement).closest?.('.codebox') && ['find', 'clear', 'split', 'background'].includes(c)) return
  e.preventDefault()
  e.stopPropagation()
  run(c, 'key', clear)
}, true)

startViews()
void begin().then((started) => {
  app.on((e) => {
    if (e.t === 'command') run(e.command, 'menu', clear)
  })
  let was = get().settings
  syncViews()
  startDragging()
  startWatching()
  startFiles(started.drafts)
  onQuit(askQuit)
  if (started.quitting) askQuit()
  onCloseTab(shut)
  onSave((p) => void save(p))
  onNewFile((p) => void openFile(p, { edit: true }))
  listenForMenus()
  createRoot(document.getElementById('root')!).render(<App />)
  subscribe(() => {
    if (get().settings !== was) {
      was = get().settings
      for (const v of views.values()) v.apply()
    }
  })
  // For the app's own tests, which read terminals and state directly.
  if (started.test) Object.assign(window, { lf: { get, set, views, pretendFront, pretendIdle, openFile, openWith, newTerminal, toBackground, toDesk, look, text: (id: string) => views.get(id)?.text() ?? null } })
})
