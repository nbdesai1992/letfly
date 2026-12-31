import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppEvent, Bridge } from '../core/bridge'

const bridge: Bridge = {
  start: () => ipcRenderer.invoke('start'),
  save: (p) => ipcRenderer.send('save', p),
  create: (o) => ipcRenderer.invoke('create', o),
  attach: (id, n) => ipcRenderer.send('host', { t: 'attach', id, n }),
  detach: (id) => ipcRenderer.send('host', { t: 'detach', id }),
  write: (id, data, raw) => ipcRenderer.send('host', { t: 'write', id, data, raw }),
  resize: (id, cols, rows) => ipcRenderer.send('host', { t: 'resize', id, cols, rows }),
  ack: (id, bytes) => ipcRenderer.send('host', { t: 'ack', id, bytes }),
  closeTerm: (id) => ipcRenderer.send('host', { t: 'close', id }),
  restartTerms: (id) => ipcRenderer.send('restart', id),
  clearTerm: (id) => ipcRenderer.send('host', { t: 'clear', id }),
  left: (id) => ipcRenderer.send('host', { t: 'left', id }),
  mark: (id, as) => ipcRenderer.send('host', { t: 'mark', id, as }),
  resume: (id) => ipcRenderer.send('host', { t: 'resume', id }),
  idle: () => ipcRenderer.invoke('idle'),
  trace: (id) => ipcRenderer.invoke('trace', id),
  commands: (id) => ipcRenderer.invoke('commands', id),
  theme: (c) => ipcRenderer.send('theme', c),
  switchEnv: (id, next, to) => ipcRenderer.invoke('switch', id, next, to),
  moved: (id, event) => ipcRenderer.send('host', { t: 'note', id, event }),
  folder: (p) => ipcRenderer.invoke('folder', p),
  agree: (p, seen, names) => ipcRenderer.invoke('agree', p, seen, names),
  saveWorkspace: (p, w) => ipcRenderer.invoke('save-workspace', p, w),
  decline: (p, seen, names) => ipcRenderer.send('decline', p, seen, names),
  readDoc: (p, looking) => ipcRenderer.invoke('read-doc', p, !!looking),
  saveDoc: (p, text, tag) => ipcRenderer.invoke('save-doc', p, text, tag),
  draft: (p, d) => ipcRenderer.send('draft', p, d),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  restartToUpdate: () => ipcRenderer.send('restart-to-update'),
  quitNow: () => ipcRenderer.send('quit-now'),
  quitLater: () => ipcRenderer.send('quit-later'),
  letters: (roots) => ipcRenderer.invoke('letters', roots),
  day: (date) => ipcRenderer.invoke('day', date),
  showRecord: (date) => ipcRenderer.send('show-record', date),
  list: (dir) => ipcRenderer.invoke('list', dir),
  watch: (dirs) => ipcRenderer.send('watch', dirs),
  make: (dir, name, folder) => ipcRenderer.invoke('make', dir, name, folder),
  openOutside: (p) => ipcRenderer.send('open-outside', p),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  openLink: (u) => ipcRenderer.send('open-link', u),
  pathOf: (f) => webUtils.getPathForFile(f),
  windowFull: () => ipcRenderer.invoke('full'),
  on: (fn) => {
    const h = (_: unknown, e: AppEvent) => fn(e)
    ipcRenderer.on('event', h)
    return () => ipcRenderer.off('event', h)
  },
  onData: (fn) => {
    const h = (_: unknown, id: string, bytes: Uint8Array) => fn(id, bytes)
    ipcRenderer.on('data', h)
    return () => ipcRenderer.off('data', h)
  }
}

contextBridge.exposeInMainWorld('letfly', bridge)
