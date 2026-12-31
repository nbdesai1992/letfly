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
 * program a word like "python" runs.
 */
export const agreement = (w: Workspace): string => JSON.stringify([w.environment, w.settingsFile, ...w.start.map((s) => s.run)])

/** Anything that shows nothing, or turns text around, could make a command look like another one. It is spelled out. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Variation_Selector}\u115f\u1160\u2800\u3164\uffa0]|\u034f|\u17b4|\u17b5|(?! )\p{Zs}/gu
export const plainlyShown = (run: string): string => run.replace(UNSEEN, (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`)

/**
 * Names that decide which programs run, or what they load, or where they talk to. A settings
 * file is read by a yes to its name, and what is in it can change later, so it never sets these.
 */
const STEERS =
  /^(LETFLY|ELECTRON|DYLD|LD|BASH_FUNC|XDG|GIT|SSH|NPM_CONFIG|BUNDLE|CLAUDE|ZSH|FISH|PYENV|RBENV|NVM|CONDA|COREPACK|YARN|MAVEN|GRADLE)_|_PROXY$|^(PATH|HOME|SHELL|USER|LOGNAME|TERM|TERMINFO|TERMINFO_DIRS|TERMCAP|TMPDIR|IFS|ENV|BASH_ENV|BASHOPTS|SHELLOPTS|PROMPT_COMMAND|PROMPT|RPROMPT|PS[0-4]|ZDOTDIR|FPATH|CDPATH|MANPATH|MODULE_PATH|HISTFILE|INPUTRC|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|PYTHON(PATH|HOME|STARTUP|INSPECT|USERBASE|EXECUTABLE|BREAKPOINT|WARNINGS)|PERL5(LIB|OPT|DB)|RUBY(LIB|OPT)|GEM_(HOME|PATH)|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|JAVA_HOME|EDITOR|VISUAL|PAGER|MANPAGER|BROWSER|LESS(OPEN|CLOSE)?|SSL_CERT_(FILE|DIR)|CURL_CA_BUNDLE|CURL_HOME|REQUESTS_CA_BUNDLE|ANTHROPIC_(BASE_URL|AUTH_TOKEN|CUSTOM_HEADERS)|VIRTUAL_ENV)$/i

/** The values a new shell may get from a settings file, and the names that were left out. */
export function safeVars(vars: Record<string, string>): { vars: Record<string, string>; left: string[] } {
  const all = Object.entries(vars).filter(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === 'string' && !v.includes('\0'))
  return { vars: Object.fromEntries(all.filter(([k]) => !STEERS.test(k))), left: all.map(([k]) => k).filter((k) => STEERS.test(k)) }
}
