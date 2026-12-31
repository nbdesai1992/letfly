/**
 * The only keys the app takes for itself. Everything else, Esc and Control keys
 * included, belongs to the program in the terminal.
 */
export type Command =
  | 'side' | 'explorer' | 'new' | 'new-here' | 'split' | 'background' | 'find' | 'clear' | 'settings'
  | 'desk-1' | 'desk-2' | 'desk-3' | 'desk-4' | 'next' | 'save' | 'bigger' | 'smaller' | 'normal' | 'close'

export interface Key {
  code: string
  meta: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
}

export const SHORTCUTS: Record<Command, { code: string; ctrl?: true; shift?: true; show: string }> = {
  side: { code: 'KeyB', show: 'Command+B' },
  explorer: { code: 'KeyE', shift: true, show: 'Shift+Command+E' },
  new: { code: 'KeyN', show: 'Command+N' },
  'new-here': { code: 'Backquote', ctrl: true, shift: true, show: 'Control+Shift+`' },
  split: { code: 'Backslash', show: 'Command+\\' },
  background: { code: 'KeyB', shift: true, show: 'Shift+Command+B' },
  find: { code: 'KeyF', show: 'Command+F' },
  clear: { code: 'KeyK', show: 'Command+K' },
  settings: { code: 'Comma', show: 'Command+,' },
  'desk-1': { code: 'Digit1', show: 'Command+1' },
  'desk-2': { code: 'Digit2', show: 'Command+2' },
  'desk-3': { code: 'Digit3', show: 'Command+3' },
  'desk-4': { code: 'Digit4', show: 'Command+4' },
  next: { code: 'KeyJ', show: 'Command+J' },
  save: { code: 'KeyS', show: 'Command+S' },
  bigger: { code: 'Equal', show: 'Command+=' },
  smaller: { code: 'Minus', show: 'Command+-' },
  normal: { code: 'Digit0', show: 'Command+0' },
  close: { code: 'KeyW', show: 'Command+W' }
}

export function commandFor(k: Key): Command | null {
  if (k.alt) return null
  for (const [name, s] of Object.entries(SHORTCUTS) as [Command, (typeof SHORTCUTS)[Command]][]) {
    const wantsCtrl = !!s.ctrl
    if (s.code !== k.code || wantsCtrl !== k.ctrl || wantsCtrl === k.meta) continue
    // "Command +" is typed with Shift on most keyboards.
    if (!!s.shift === k.shift || name === 'bigger') return name
  }
  return null
}
