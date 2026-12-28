import { Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { BRAND } from '../brand'
import { SHORTCUTS, type Command } from '../core/keys'

export function buildMenu(run: (c: Command) => void, quitAll: () => void): Menu {
  const item = (label: string, c: Command): MenuItemConstructorOptions => ({ label, accelerator: SHORTCUTS[c].show, click: () => run(c) })
  const line: MenuItemConstructorOptions = { type: 'separator' }
  return Menu.buildFromTemplate([
    {
      label: BRAND.name,
      submenu: [
        { role: 'about' },
        line,
        item('Settings…', 'settings'),
        line,
        { role: 'services' },
        line,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        line,
        { label: `Quit ${BRAND.name}`, accelerator: 'Command+Q', role: 'quit' },
        { label: 'Quit and Close All Terminals…', accelerator: 'Option+Command+Q', click: quitAll }
      ]
    },
    {
      label: 'Terminal',
      submenu: [
        item('New Terminal…', 'new'),
        item('New Terminal in This Folder', 'new-here'),
        item('Split', 'split'),
        line,
        item('Send to Background', 'background'),
        item('Clear', 'clear'),
        line,
        item('Close', 'close')
      ]
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, line, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, line, item('Find…', 'find')]
    },
    {
      label: 'View',
      submenu: [
        item('Side Panel', 'side'),
        item('Explorer', 'explorer'),
        line,
        ...([1, 2, 3, 4] as const).map((n) => item(`Desk Position ${n}`, `desk-${n}`)),
        line,
        item('Bigger Text', 'bigger'),
        item('Smaller Text', 'smaller'),
        item('Normal Text', 'normal'),
        line,
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: `${BRAND.name} on GitHub`, click: () => void shell.openExternal(`https://github.com/${BRAND.repo}`) }] }
  ])
}
