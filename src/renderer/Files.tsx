import { useEffect, useRef, useState } from 'react'
import { envLines, readTable } from '../core/files'
import { tilde } from '../core/names'
import { FILE } from '../core/workspace'
import { baseName, parent } from '../core/tree'
import { canEdit, edit, openFile, refresh, save, shut, stopEditing, typed, useDirty, useOpen, type Open } from './opened'
import { Guard } from './Guard'
import { drawn, Markdown } from './Markdown'
import { say, set, use } from './store'

/** One editor, made when the first file with code is shown, and reused after that. */
function Code({ path, o }: { path: string; o: Open }) {
  const box = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const made = useRef<{ dispose: () => void; size: (n: number) => void; show: (path: string, text: string, readOnly: boolean, plain: boolean) => void } | null>(null)
  const size = use((s) => s.settings.fontSize)
  const text = o.typed ?? o.doc?.text ?? ''
  const plain = !!o.doc?.big
  useEffect(() => {
    let gone = false
    void import('./monaco').then(({ monaco, languageOf }) => {
      if (gone) return
      const e = monaco.editor.create(box.current!, {
        model: null, automaticLayout: true, minimap: { enabled: false }, bracketPairColorization: { enabled: false }, fontFamily: '"SF Mono", SFMono-Regular, ui-monospace, Menlo, monospace', lineHeight: 1.6, scrollBeyondLastLine: false, renderLineHighlight: 'line',
        padding: { top: 12, bottom: 12 }, wordWrap: 'on', stickyScroll: { enabled: false }, unicodeHighlight: { nonBasicASCII: false }, quickSuggestions: false, suggestOnTriggerCharacters: false, wordBasedSuggestions: 'off', links: false, occurrencesHighlight: 'off'
      })
      let on = ''
      let quiet = false
      const change = e.onDidChangeModelContent(() => {
        if (!quiet) typed(on, e.getValue())
      })
      made.current = {
        size: (n) => e.updateOptions({ fontSize: n }),
        show: (p, t, readOnly, simple) => {
          const model = e.getModel()
          if (p !== on) {
            on = p
            quiet = true
            e.setModel(monaco.editor.createModel(t, simple ? 'plaintext' : languageOf(p)))
            quiet = false
            model?.dispose()
          } else if (model && model.getValue() !== t) {
            // Changed on disk. Keep the place you were reading.
            const view = e.saveViewState()
            quiet = true
            model.setValue(t)
            quiet = false
            e.restoreViewState(view)
          }
          const was = e.getOption(monaco.editor.EditorOption.readOnly)
          e.updateOptions({ readOnly, domReadOnly: readOnly, renderLineHighlight: readOnly ? 'none' : 'line' })
          // Never take the keyboard from something else you have started typing in.
          const at = document.activeElement
          if (was && !readOnly && (!at || at === document.body || at.closest('#file'))) e.focus()
        },
        dispose: () => {
          change.dispose()
          e.getModel()?.dispose()
          e.dispose()
        }
      }
      e.updateOptions({ readOnly: true })
      setReady(true)
    }).catch(() => say('Letfly was updated while it was open. Quit and open it again to see files.'))
    return () => {
      gone = true
      made.current?.dispose()
      made.current = null
    }
  }, [])
  useEffect(() => made.current?.size(size), [ready, size])
  useEffect(() => made.current?.show(path, text, !o.editing, plain), [ready, path, text, o.editing, plain])
  return <div className="codebox" ref={box} data-ready={ready} />
}

/** Names, with every value behind dots until you ask. */
function Secrets({ text, show }: { text: string; show: boolean }) {
  return (
    <pre className="code">
      {envLines(text).map((l, i) => <div key={i}>{l.shown}{l.value !== null && <i>{show ? l.value : '••••••••'}</i>}{!l.shown && l.value === null && ' '}</div>)}
    </pre>
  )
}

function Table({ text, tabs }: { text: string; tabs: boolean }) {
  const { rows, more } = readTable(text, tabs ? '\t' : ',')
  const [head, ...body] = rows
  return (
    <div className="grid">
      <table>
        <thead><tr>{head?.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
      </table>
      {more && <p className="empty">Only the first {body.length.toLocaleString('en-US')} rows are shown.</p>}
    </div>
  )
}

/** What is inside the file, drawn the way it is meant to be read. */
function View({ path, o, show, source }: { path: string; o: Open; show: boolean; source: boolean }) {
  const { doc } = o
  if (o.editing) return <Code path={path} o={o} />
  if (!doc) return <p className="empty">This file is not there any more.</p>
  if (doc.kind === 'image' && !source) return <div className="pic"><img src={drawn(path, doc.stamp)} alt={baseName(path)} /></div>
  if (doc.kind === 'pdf') return <iframe className="frame" title={baseName(path)} src={drawn(path, doc.stamp)} />
  if (doc.text === null) return <p className="empty">This is not a text file, so there is nothing to show here.</p>
  if (doc.kind === 'env') return <Secrets text={doc.text} show={show} />
  if (!source && !doc.big) {
    if (doc.kind === 'markdown' && doc.size < 1024 * 1024) return <Markdown text={doc.text} path={path} />
    if (doc.kind === 'html') return <iframe className="frame page" sandbox="" title={baseName(path)} src={drawn(path, doc.stamp)} />
    if (doc.kind === 'csv') return <Table text={doc.text} tabs={path.toLowerCase().endsWith('.tsv')} />
  }
  return <Code path={path} o={o} />
}

function Tab({ path }: { path: string }) {
  const on = use((s) => s.tab === path)
  const dirty = useDirty(path)
  return (
    <div className={on ? 'on' : ''} title={path}>
      <button data-tab={path} onClick={() => void openFile(path)}>{baseName(path)}{dirty && <i className="dot" aria-label="Not saved" />}</button>
      <button data-shut={path} aria-label={`Close ${baseName(path)}`} onClick={() => shut(path)}>×</button>
    </div>
  )
}

export function Files() {
  const { tabs, tab, beside, home } = { tabs: use((s) => s.tabs), tab: use((s) => s.tab), beside: use((s) => s.beside), home: use((s) => s.home) }
  const o = useOpen(tab)
  const [shown, setShown] = useState<string | null>(null)
  const [source, setSource] = useState<string | null>(null)
  useEffect(() => {
    if (tab) void refresh(tab)
    // Values are hidden again as soon as another file is shown.
    return () => setShown(null)
  }, [tab])
  const doc = o?.doc
  const kind = doc?.kind
  const conf = !!tab?.endsWith(`/${FILE}`)
  const both = (kind === 'markdown' || kind === 'html' || kind === 'csv' || (kind === 'image' && doc?.text != null)) && !doc?.big
  return (
    <div className="file" id="file">
      {tabs.length > 0 && <div className="tabs">{tabs.map((t) => <Tab key={t} path={t} />)}</div>}
      {!tab ? (
        <p className="empty">Pick a file from the folders on the left.</p>
      ) : (
        <>
          <div className="vh">
            <span title={tab}>{tilde(tab, home)}</span>
            {o?.editing ? (
              <>
                <button className="btn" data-fact="cancel" onClick={() => stopEditing(tab)}>Cancel</button>
                <button className="btn hi" data-fact="save" onClick={() => void save(tab)}>Save</button>
              </>
            ) : (
              <>
                {kind === 'env' && <button className="btn" data-fact="show" onClick={() => setShown(shown === tab ? null : tab)}>{shown === tab ? 'Hide values' : 'Show values'}</button>}
                {both && <button className="btn" data-fact="source" aria-pressed={source === tab} onClick={() => setSource(source === tab ? null : tab)}>{source === tab ? 'Page' : 'Source'}</button>}
                {conf && <button className="btn" onClick={() => set({ sheet: { kind: 'folder', path: parent(parent(tab)) } })}>Change settings</button>}
                {canEdit(doc) && !conf && <button className="btn" data-fact="edit" onClick={() => edit(tab)}>Edit</button>}
              </>
            )}
            <button className="btn" data-fact="beside" aria-pressed={beside} onClick={() => set({ beside: !beside })}>{beside ? 'Full width' : 'Beside terminals'}</button>
          </div>
          {o?.clash && (
            <div className="clash" role="alert">
              <span>{o.clash.doc === null ? 'This file was deleted while you were typing.' : 'This file changed on disk while you were typing.'}</span>
              {o.clash.doc !== null && <button className="btn" data-fact="theirs" onClick={() => stopEditing(tab, true)}>Use what is there now</button>}
              <button className="btn" data-fact="mine" onClick={() => void save(tab, true)}>Keep mine and save</button>
            </div>
          )}
          {doc?.big && <div className="clash"><span>This file is over 5 MB. {doc.text === null ? '' : 'Its first part is shown, without colors, and it cannot be edited here.'}</span></div>}
          {doc?.odd && <div className="clash"><span>This file uses an older encoding. Some letters may look wrong, and it cannot be edited here without changing them.</span></div>}
          <div className="view"><Guard on={`${tab} ${doc?.stamp} ${source === tab}`} what="This file could not be drawn. Source may still show it.">{o && <View path={tab} o={o} show={shown === tab} source={source === tab} />}</Guard></div>
        </>
      )}
    </div>
  )
}
