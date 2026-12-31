import * as monaco from 'monaco-editor/editor.js'
import 'monaco-editor/basic-languages/monaco.contribution.js'
import 'monaco-editor/features/bracketMatching/register.js'
import 'monaco-editor/features/caretOperations/register.js'
import 'monaco-editor/features/clipboard/register.js'
import 'monaco-editor/features/codicon/register.js'
import 'monaco-editor/features/comment/register.js'
import 'monaco-editor/features/cursorUndo/register.js'
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/folding/register.js'
import 'monaco-editor/features/indentation/register.js'
import 'monaco-editor/features/linesOperations/register.js'
import 'monaco-editor/features/multicursor/register.js'
import 'monaco-editor/features/smartSelect/register.js'
import 'monaco-editor/features/wordOperations/register.js'
// oxlint-disable-next-line import/default
import Worker from 'monaco-editor/editor/editor.worker.js?worker'

/** VS Code's own editor, without the language servers. Loaded only when a file is first shown. */
self.MonacoEnvironment = { getWorker: () => new Worker() }

const add = (id: string, extensions: string[], rules: monaco.languages.IMonarchLanguage['tokenizer'], filenames: string[] = []): void => {
  monaco.languages.register({ id, extensions, filenames })
  monaco.languages.setMonarchTokensProvider(id, { defaultToken: '', tokenizer: rules })
}
add('json', ['.json', '.jsonc', '.jsonl', '.webmanifest'], {
  root: [
    [/\/\/.*$/, 'comment'],
    [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'type'],
    [/"(?:[^"\\]|\\.)*"/, 'string'],
    [/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/, 'number'],
    [/\b(?:true|false|null)\b/, 'keyword'],
    [/[{}[\],:]/, 'delimiter']
  ]
})
add('toml', ['.toml', '.lock'], {
  root: [
    [/#.*$/, 'comment'],
    [/^\s*\[\[?[^\]]*\]\]?/, 'type'],
    [/^\s*[\w."'-]+(?=\s*=)/, 'attribute.name'],
    [/"(?:[^"\\]|\\.)*"|'[^']*'/, 'string'],
    [/\b(?:true|false)\b/, 'keyword'],
    [/[-+]?\d[\d_.:TZ-]*/, 'number']
  ]
})

monaco.editor.defineTheme('letfly', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: '', foreground: 'dcd9d1' },
    { token: 'comment', foreground: '8f8b82' },
    { token: 'keyword', foreground: 'c79be0' },
    { token: 'string', foreground: '8cc084' },
    { token: 'number', foreground: 'e2b968' },
    { token: 'type', foreground: '7aa7f0' },
    { token: 'tag', foreground: '7aa7f0' },
    { token: 'attribute.name', foreground: '74c3c0' },
    { token: 'attribute.value', foreground: '8cc084' },
    { token: 'delimiter', foreground: 'aeaaa1' }
  ],
  colors: {
    'editor.background': '#1f1f1d', 'editor.foreground': '#dcd9d1', 'editorLineNumber.foreground': '#5f5c55', 'editorLineNumber.activeForeground': '#aeaaa1', 'editor.selectionBackground': '#4a4a44', 'editor.inactiveSelectionBackground': '#383833',
    'editor.lineHighlightBackground': '#262523', 'editor.lineHighlightBorder': '#00000000', 'editorCursor.foreground': '#e6e2d8', 'editorWidget.background': '#292826', 'editorWidget.border': '#57544d', 'editorIndentGuide.background1': '#33322f',
    'scrollbarSlider.background': '#ffffff1c', 'scrollbarSlider.hoverBackground': '#ffffff33', 'scrollbarSlider.activeBackground': '#ffffff40', focusBorder: '#d9d4c8', 'input.background': '#161614'
  }
})
monaco.editor.setTheme('letfly')

/** The language for a file, by its name or its ending. */
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  for (const l of monaco.languages.getLanguages()) if (l.filenames?.some((f) => f.toLowerCase() === name)) return l.id
  let best = { id: 'plaintext', size: 0 }
  for (const l of monaco.languages.getLanguages()) for (const x of l.extensions ?? []) if (name.endsWith(x.toLowerCase()) && x.length > best.size) best = { id: l.id, size: x.length }
  return best.id
}

export { monaco }
