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

/** Control characters could make a command look like another one on screen. */
// oxlint-disable-next-line no-control-regex
export const plainlyShown = (run: string): string => run.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
