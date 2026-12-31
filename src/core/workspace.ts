/** A folder's own settings, kept in the folder so they travel with it. */
export const FILE = '.letfly/workspace.json'

export interface Start {
  name: string
  run: string
}

export interface Workspace {
  /** Which environment, by its label, so the file means the same on another Mac. */
  environment: string | null
  /** A settings file in the folder, such as .env.staging. Its name only, never what is in it. */
  settingsFile: string | null
  /** What to start when the folder is opened. */
  start: Start[]
}

export const noWorkspace = (): Workspace => ({ environment: null, settingsFile: null, start: [] })
export const MOST_STARTS = 8

/** Read whatever is in the file, which may have come with someone else's code. */
export function readWorkspace(text: string): Workspace {
  let o: Record<string, unknown>
  try {
    const x: unknown = JSON.parse(text)
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return noWorkspace()
    o = x as Record<string, unknown>
  } catch {
    return noWorkspace()
  }
  const start = Array.isArray(o.open_with_folder) ? o.open_with_folder : []
  return {
    environment: typeof o.environment === 'string' ? o.environment.slice(0, 200) : null,
    settingsFile: typeof o.settings_file === 'string' && okSettingsFile(o.settings_file) ? o.settings_file : null,
    start: start
      .flatMap((s: unknown) => {
        const { name, run } = (typeof s === 'object' && s !== null ? s : {}) as Record<string, unknown>
        return typeof run === 'string' && run.trim() ? [{ name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : run.trim().slice(0, 60), run: run.trim() }] : []
      })
      .slice(0, MOST_STARTS)
  }
}

/** Only a settings file, and only in the folder itself. */
export const okSettingsFile = (name: string): boolean => /^\.env(\.[\w.-]+)?$|^[\w-][\w.-]*\.env$/.test(name) && !name.includes('..')

export const writeWorkspace = (w: Workspace): string => `${JSON.stringify({ environment: w.environment, settings_file: w.settingsFile, open_with_folder: w.start.map(({ name, run }) => ({ name, run })) }, null, 2)}\n`

/**
 * What exactly was agreed to. Any change to a command, its order, or the number of
 * them is a new question. So is the environment, since its folder decides which
 * program a word like "python" runs, and so is a new name in the settings file.
 */
export const agreement = (w: Workspace, names: string[] = []): string => JSON.stringify([w.environment, w.settingsFile, ...w.start.map((s) => s.run), ...(w.settingsFile ? [{ names: [...names].sort() }] : [])])

/** Anything that shows nothing, or turns text around, could make a command look like another one. It is spelled out. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Variation_Selector}\u115f\u1160\u2800\u3164\uffa0]|\u034f|\u17b4|\u17b5|(?! )\p{Zs}/gu
export const plainlyShown = (run: string): string => run.replace(UNSEEN, (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`)

/**
 * Names that decide which programs run, what they load, or where they talk to. No list like this is ever
 * complete, so it is the second lock and not the first: a yes to a settings file covers the names that were
 * in it then, and a new one is a new question. These are refused even with a yes.
 */
const STEERS = new RegExp(
  [
    // Everything that belongs to a tool which can be told to run something.
    '^(LETFLY|ELECTRON|DYLD|LD|BASH_FUNC|XDG|GIT|SSH|NPM_CONFIG|BUNDLE|CLAUDE|ZSH|FISH|PYENV|RBENV|NVM|CONDA|COREPACK|YARN|MAVEN|GRADLE|TERM|SHELL|PIP|UV|POETRY|CARGO|RUSTUP|OPENSSL|STARSHIP|RIPGREP|HOMEBREW|DIRENV|LUA|PERL5?|RUBY|PYTHON|JAVA|JDK|_JAVA|LESS|MAN|FZF|TMUX|VIM|NVIM)(_|$)',
    '_PROXY$|_PAGER$|_EDITOR$|_WRAPPER$|_ASKPASS$|^ANTHROPIC_(.*BASE_URL|AUTH_TOKEN|CUSTOM_HEADERS)$|^AWS_(CONFIG_FILE|SHARED_CREDENTIALS_FILE)$|^DOCKER_CONFIG$',
    '^R?PS\\d*$|^R?PROMPT\\d*$|^SPROMPT$|^PROMPT_COMMAND$',
    '^(PATH|HOME|USER|LOGNAME|TMPDIR|TMP|TEMP|IFS|ENV|BASHOPTS|SHELLOPTS|ZDOTDIR|FPATH|CDPATH|MANPATH|MANOPT|MODULE_PATH|HISTFILE|INPUTRC|TERMINFO.*|TERMCAP|LESS.*|PERL.*|RUBY.*|PYTHON.*|LUA.*|GEM.*|MAKEFILES|MAKEFLAGS|GNUMAKEFLAGS|VIMINIT|EXINIT|GVIMINIT|KUBECONFIG|GOFLAGS|GOPROXY|GOENV|RUSTC|RUSTFLAGS|CC|CXX|LD|PHPRC|PHP_INI_SCAN_DIR|EDITOR|VISUAL|PAGER|BROWSER|NODE_(OPTIONS|PATH|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|REPL_EXTERNAL_MODULE)|SSL_CERT_(FILE|DIR)|CURL_(CA_BUNDLE|HOME)|REQUESTS_CA_BUNDLE|VIRTUAL_ENV|BASH_ENV)$'
  ].join('|'),
  'i'
)

/** The values a new shell may get from a settings file, and the names that were left out. */
export function safeVars(vars: Record<string, string>): { vars: Record<string, string>; left: string[] } {
  const all = Object.entries(vars).filter(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === 'string' && !v.includes('\0'))
  return { vars: Object.fromEntries(all.filter(([k]) => !STEERS.test(k))), left: all.map(([k]) => k).filter((k) => STEERS.test(k)) }
}
