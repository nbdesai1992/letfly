import { Terminal, type IBufferRange, type IDecoration, type IMarker, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { deskIds, look, onDesk as isOnDesk, visibleIds } from '../core/desk'
import { disguised } from '../core/links'
import { cut } from '../core/names'
import { safePaste, shellPaths } from '../core/paste'
import { markOf } from '../core/turns'
import { pressed } from './eyes'
import { app, get, onDesk, set, showsTerms, subscribe } from './store'

export const theme: ITheme = {
  background: '#161614', foreground: '#dcd9d1', cursor: '#e6e2d8', cursorAccent: '#161614', selectionBackground: '#4a4a44', selectionInactiveBackground: '#383833',
  scrollbarSliderBackground: '#ffffff1c', scrollbarSliderHoverBackground: '#ffffff33', scrollbarSliderActiveBackground: '#ffffff40', overviewRulerBorder: '#00000000',
  black: '#1f1f1d', red: '#f07a63', green: '#8cc084', yellow: '#e2b968', blue: '#7aa7f0', magenta: '#c79be0', cyan: '#74c3c0', white: '#dcd9d1',
  brightBlack: '#8f8b82', brightRed: '#ff9b86', brightGreen: '#a9d6a1', brightYellow: '#f2d18d', brightBlue: '#a0c2fa', brightMagenta: '#dcb9ef', brightCyan: '#98dbd8', brightWhite: '#ffffff'
}

/**
 * The host answers programs' questions about the terminal, whether or not a
 * window is open. If this copy answered as well, the second answer would be
 * typed into the program.
 */
function stayQuiet(t: Terminal): void {
  const p = t.parser
  const yes = (): boolean => true
  for (const id of [{ final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { prefix: '>', final: 'q' }, { prefix: '?', final: 'u' }, { final: 't' }])
    p.registerCsiHandler(id, yes)
  p.registerCsiHandler({ intermediates: '$', final: 'p' }, yes)
  p.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, yes)
  p.registerDcsHandler({ intermediates: '$', final: 'q' }, yes)
  p.registerDcsHandler({ intermediates: '+', final: 'q' }, yes)
  for (const code of [4, 10, 11, 12]) p.registerOscHandler(code, (s) => s.split(';').includes('?'))
}

let looks = 0

/** One terminal on screen. It lives outside React, so moving it between panes never redraws it from nothing. */
export class View {
  readonly root = document.createElement('div')
  readonly term: Terminal
  readonly search = new SearchAddon()
  private fit = new FitAddon()
  private gl: WebglAddon | null = null
  private opened = false
  private loaded = false
  private gone = false
  private watcher = new ResizeObserver(() => this.soon())
  private due = 0
  private sent = ''
  /** Which request for a picture we are waiting for. Anything meant for an earlier one is ignored. */
  private look = 0
  private live = false
  private left: IMarker | null = null
  private line: IDecoration | null = null

  constructor(readonly id: string) {
    this.root.className = 'view'
    const s = get().settings
    const t = get().terms[id]
    this.term = new Terminal({
      cols: t?.cols ?? 100, rows: t?.rows ?? 30, scrollback: 10_000, allowProposedApi: true, theme, cursorBlink: false,
      fontFamily: '"SF Mono", SFMono-Regular, ui-monospace, Menlo, monospace', fontSize: s.fontSize, lineHeight: 1.25, macOptionIsMeta: s.optionIsMeta,
      macOptionClickForcesSelection: true, rightClickSelectsWord: false, smoothScrollDuration: 0, overviewRuler: { width: 9 }, scrollOnUserInput: true,
      linkHandler: {
        // A program chooses both what a link says and where it goes. The address shows when you point at it.
        activate: (e, uri, range) => { if (e.metaKey) this.follow(uri, range) },
        hover: (_e, uri) => { this.root.title = uri },
        leave: () => { this.root.title = '' },
        allowNonHttpProtocols: false
      }
    })
    this.term.loadAddon(this.fit)
    this.term.loadAddon(this.search)
    this.term.loadAddon(new Unicode11Addon())
    this.term.unicode.activeVersion = '11'
    this.term.loadAddon(new WebLinksAddon((e, uri) => { if (e.metaKey) app.openLink(uri) }))
    stayQuiet(this.term)
    this.term.onData((d) => app.write(id, d))
    this.term.onBinary((d) => app.write(id, d, true))
    this.term.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown') pressed(id)
      // A new line without sending, which Claude Code and shells both understand.
      if (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') app.write(id, '\x1b\r')
        e.preventDefault()
        return false
      }
      return true
    })
    this.root.addEventListener('focusin', () => {
      const d = get().desk
      if (isOnDesk(d, id) && (d.focus !== id || d.peek)) set({ desk: look(d, id) })
    })
    // Before xterm sees it, because xterm pastes control characters as they are.
    this.root.addEventListener('paste', (e) => {
      const c = e.clipboardData
      if (!c) return
      e.preventDefault()
      e.stopPropagation()
      const text = c.getData('text/plain')
      if (text) this.term.paste(safePaste(text))
      // A screenshot has no text, so tell the program to read the clipboard itself.
      else if ([...c.items].some((i) => i.type.startsWith('image/'))) app.write(id, '\x16')
    }, true)
    this.root.addEventListener('dragover', (e) => {
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      if (get().over !== id) set({ over: id })
    })
    this.root.addEventListener('dragleave', (e) => {
      if (!this.root.contains(e.relatedTarget as Node | null)) set({ over: null })
    })
    this.root.addEventListener('drop', (e) => {
      e.preventDefault()
      e.stopPropagation()
      set({ over: null })
      this.paths([...(e.dataTransfer?.files ?? [])].map((f) => app.pathOf(f)).filter(Boolean))
    })
    this.attach()
  }

  /** Ask for a picture of this terminal, and everything after it. */
  attach(): void {
    this.look = ++looks
    this.live = false
    app.attach(this.id, this.look)
  }

  /** Files always become paths. They are never opened, whatever they are. */
  paths(list: string[]): void {
    if (!list.length) return
    this.term.paste(shellPaths(list))
    this.focus()
  }

  mount(into: HTMLElement): void {
    if (this.root.parentElement !== into) into.append(this.root)
    if (!this.opened) {
      this.opened = true
      this.term.open(this.root)
      try {
        this.gl = new WebglAddon()
        this.gl.onContextLoss(() => {
          this.gl?.dispose()
          this.gl = null
        })
        this.term.loadAddon(this.gl)
      } catch {
        this.gl = null
      }
    }
    this.watcher.observe(this.root)
    this.size()
  }

  unmount(from: HTMLElement): void {
    if (this.root.parentElement === from) {
      this.watcher.unobserve(this.root)
      this.root.remove()
    }
  }

  private soon(): void {
    if (!this.due) this.due = requestAnimationFrame(() => ((this.due = 0), this.size()))
  }

  size(): void {
    if (this.gone || !this.loaded || !this.root.isConnected || this.root.clientWidth < 40 || this.root.clientHeight < 20) return
    const d = this.fit.proposeDimensions()
    if (!d || !Number.isFinite(d.cols) || !Number.isFinite(d.rows)) return
    if (d.cols !== this.term.cols || d.rows !== this.term.rows) this.term.resize(d.cols, d.rows)
    const key = `${d.cols}x${d.rows}`
    if (key !== this.sent) {
      this.sent = key
      app.resize(this.id, d.cols, d.rows)
    }
  }

  /** The end of the output is on screen. */
  atEnd(): boolean {
    const b = this.term.buffer.active
    return b.viewportY >= b.baseY
  }

  /** A full-screen program is showing. */
  full(): boolean {
    return this.term.buffer.active.type === 'alternate'
  }

  /** You stopped reading here. */
  leave(): void {
    if (this.full()) return
    this.left?.dispose()
    this.left = this.term.registerMarker(0) ?? null
    this.showNew()
  }

  /** A thin line above what came since you looked. Only while it is unread, and only where there is scrollback. */
  showNew(): void {
    const t = get().terms[this.id]
    const want = !!t && ['back', 'ask'].includes(markOf(t)) && !this.full() && !!this.left && !this.left.isDisposed
    if (!want) {
      this.line?.dispose()
      this.line = null
      return
    }
    if (this.line && !this.line.isDisposed) return
    const b = this.term.buffer.active
    if (b.baseY + b.cursorY - this.left!.line < 2) return
    this.line = this.term.registerDecoration({ marker: this.left!, width: this.term.cols, layer: 'top' }) ?? null
    this.line?.onRender((el) => {
      el.className = `xterm-decoration since ${markOf(get().terms[this.id] ?? t!)}`
      el.replaceChildren(Object.assign(document.createElement('span'), { textContent: 'New since you looked' }))
    })
  }

  private follow(uri: string, range: IBufferRange): void {
    let shown = ''
    for (let y = range.start.y; y <= range.end.y; y++) shown += this.term.buffer.active.getLine(y - 1)?.translateToString(true, y === range.start.y ? range.start.x - 1 : 0, y === range.end.y ? range.end.x : undefined) ?? ''
    const really = disguised(shown, uri)
    if (really) set({ sheet: { kind: 'link', shown: cut(shown.trim(), 80), url: uri, host: really } })
    else app.openLink(uri)
  }

  snapshot(n: number | undefined, cols: number, rows: number, data: string, left?: number | null): void {
    if (n !== undefined && n !== this.look) return
    this.live = true
    this.term.resize(cols, rows)
    // Starting over is part of the text, so it happens after anything still being drawn.
    this.term.write('\x1bc' + data, () => {
      if (this.gone) return
      this.loaded = true
      this.sent = `${cols}x${rows}`
      this.size()
      this.term.scrollToBottom()
      const b = this.term.buffer.active
      this.left = left && left > 0 && left <= b.baseY + b.cursorY ? (this.term.registerMarker(-left) ?? null) : null
      this.showNew()
    })
  }

  data(bytes: Uint8Array): void {
    if (!this.live) return
    this.term.write(bytes, () => app.ack(this.id, bytes.length))
  }

  focus(): void {
    this.term.focus()
  }

  apply(): void {
    const s = get().settings
    if (this.term.options.fontSize !== s.fontSize) {
      this.term.options.fontSize = s.fontSize
      this.soon()
    }
    this.term.options.macOptionIsMeta = s.optionIsMeta
  }

  text(): string {
    const b = this.term.buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) ?? '').join('\n').trimEnd()
  }

  dispose(): void {
    // Text still being drawn finishes after this, and must find nothing to do.
    this.gone = true
    app.detach(this.id)
    this.watcher.disconnect()
    cancelAnimationFrame(this.due)
    this.root.remove()
    this.gl?.dispose()
    this.term.dispose()
  }
}

export const views = new Map<string, View>()

/** Only terminals on screen are drawn. Others keep running in the host and are redrawn when they return. */
export function syncViews(): void {
  const s = get()
  if (!s.ready) return
  // On the Day page, or with a file filling the window, only one opened over it is drawn.
  const want = new Set((showsTerms(s) ? visibleIds(s.desk) : s.desk.peek ? [s.desk.peek] : []).filter((id) => s.terms[id]))
  for (const [id, v] of views)
    if (!want.has(id)) {
      v.dispose()
      views.delete(id)
    }
  for (const id of want) if (!views.has(id)) views.set(id, new View(id))
}

export function startViews(): void {
  app.theme({ fg: theme.foreground!, bg: theme.background!, cursor: theme.cursor! })
  app.onData((id, bytes) => views.get(id)?.data(bytes))
  app.on((e) => {
    if (e.t === 'snapshot') views.get(e.id)?.snapshot(e.n, e.cols, e.rows, e.data, e.left)
    else if (e.t === 'again') for (const t of e.terms) views.get(t.id)?.attach()
  })
  onDesk(syncViews)
  let terms = get().terms
  subscribe(() => {
    if (get().terms === terms) return
    terms = get().terms
    for (const v of views.values()) v.showNew()
  })
}

export const deskOrder = (): string[] => deskIds(get().desk)
