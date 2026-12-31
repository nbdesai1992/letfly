import { Fragment, useMemo, type ReactNode } from 'react'
import { markdown, type Block, type Inline } from '../core/markdown'
import { parent } from '../core/tree'
import { openFile } from './opened'
import { app } from './store'

/** Where a link or picture in a file points, when it is another file on this Mac. */
function fileAt(path: string, href: string): string {
  const raw = href.replace(/[#?].*$/, '')
  let clean = raw
  try {
    clean = decodeURIComponent(raw)
  } catch {
    // A name with a percent sign in it, such as 100%.png.
  }
  const out: string[] = []
  for (const p of (clean.startsWith('/') ? clean : `${parent(path)}/${clean}`).split('/')) {
    if (p === '..') out.pop()
    else if (p && p !== '.') out.push(p)
  }
  return `/${out.join('/')}`
}
export const drawn = (path: string, stamp = ''): string => `lf://file${path.split('/').map(encodeURIComponent).join('/')}${stamp ? `?${stamp}` : ''}`

/** A Markdown file as a page. Made of elements, never of HTML, so nothing in it can do anything. */
export function Markdown({ text, path }: { text: string; path: string }) {
  const tree = useMemo(() => markdown(text), [text])
  const words = (all: Inline[]): ReactNode =>
    all.map((x, i) => {
      switch (x.t) {
        case 'text': return <Fragment key={i}>{x.text}</Fragment>
        case 'code': return <code key={i}>{x.text}</code>
        case 'strong': return <strong key={i}>{words(x.of)}</strong>
        case 'em': return <em key={i}>{words(x.of)}</em>
        case 'del': return <del key={i}>{words(x.of)}</del>
        case 'br': return <br key={i} />
        case 'image': return /^https?:/i.test(x.src) ? <em key={i} className="noimg">[picture on the web: {x.alt || x.src}]</em> : <img key={i} src={drawn(fileAt(path, x.src))} alt={x.alt} />
        case 'link': {
          const web = /^(https?|mailto):/i.test(x.href)
          return <button key={i} className="a" title={x.href} onClick={() => (web ? app.openLink(x.href) : x.href.startsWith('#') ? undefined : void openFile(fileAt(path, x.href)))}>{words(x.of)}</button>
        }
      }
    })
  const block = (b: Block, i: number): ReactNode => {
    switch (b.t) {
      case 'h': {
        const H = `h${b.level}` as 'h1'
        return <H key={i}>{words(b.of)}</H>
      }
      case 'p': return <p key={i}>{words(b.of)}</p>
      case 'code': return <pre key={i}><code>{b.text}</code></pre>
      case 'quote': return <blockquote key={i}>{b.of.map(block)}</blockquote>
      case 'hr': return <hr key={i} />
      case 'list': {
        const items = b.items.map((it, k) => (
          <li key={k} className={it.done === null ? '' : 'task'}>
            {it.done !== null && <input type="checkbox" checked={it.done} readOnly tabIndex={-1} />}
            {/* One short paragraph in an item needs no space around it. */}
            {it.of.length && it.of[0]!.t === 'p' ? <>{words(it.of[0]!.of)}{it.of.slice(1).map(block)}</> : it.of.map(block)}
          </li>
        ))
        return b.ordered ? <ol key={i} start={b.start}>{items}</ol> : <ul key={i}>{items}</ul>
      }
      case 'table':
        return (
          <div key={i} className="wide">
            <table>
              <thead><tr>{b.head.map((c, k) => <th key={k}>{words(c)}</th>)}</tr></thead>
              <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, n) => <td key={n}>{words(c)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )
    }
  }
  return <div className="paper md">{tree.map(block)}</div>
}
