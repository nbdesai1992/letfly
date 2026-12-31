import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isInside, LOGIN, offers, usual, type Env, type Found } from '../core/envs'
import { agreement, FILE, okSettingsFile, readWorkspace, writeWorkspace, type Start, type Workspace } from '../core/workspace'
import { envValues } from '../core/files'
import type { Agreed } from '../core/state'

const text = (p: string): Promise<string | null> => readFile(p, 'utf8').catch(() => null)
const dirs = (p: string): Promise<string[]> => readdir(p, { withFileTypes: true }).then((all) => all.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name), () => [])

/** Look at a folder, and at what is installed on this Mac. Nothing found here is run. */
export async function look(folder: string, home: string): Promise<Found> {
  const [all, nvmrc, nodeVersion, rubyVersion, pkg, nodes, rubies, condaList] = await Promise.all([
    readdir(folder, { withFileTypes: true }).catch(() => []), text(join(folder, '.nvmrc')), text(join(folder, '.node-version')), text(join(folder, '.ruby-version')), text(join(folder, 'package.json')),
    dirs(join(home, '.nvm/versions/node')), dirs(join(home, '.rbenv/versions')), text(join(home, '.conda/environments.txt'))
  ])
  const names = all.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name)
  const venvs = (await Promise.all(names.slice(0, 400).map(async (n) => ({ path: join(folder, n), cfg: await text(join(folder, n, 'pyvenv.cfg')) })))).filter((v): v is { path: string; cfg: string } => v.cfg !== null && existsSync(join(v.path, 'bin/python')))
  const usesPython = venvs.length > 0 || all.some((e) => /\.(py|ipynb)$|^(requirements.*\.txt|pyproject\.toml|setup\.(py|cfg)|environment\.ya?ml|Pipfile)$/.test(e.name))
  const conda = !usesPython
    ? []
    : (
        await Promise.all(
          (condaList ?? '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/') && existsSync(join(l, 'conda-meta'))).slice(0, 50).map(async (path) => {
            const meta = await readdir(join(path, 'conda-meta')).catch(() => [] as string[])
            return { path, python: meta.map((m) => /^python-(\d+\.\d+[\d.]*)-/.exec(m)?.[1]).find(Boolean) ?? null, base: !path.includes('/envs/') }
          })
        )
      ).filter((c) => c.python)
  return {
    venvs, conda,
    nodeWanted: nvmrc ?? nodeVersion,
    nodeUsed: !!(nvmrc ?? nodeVersion ?? pkg),
    nodes: nodes.filter((v) => /^v\d/.test(v)).map((version) => ({ version, path: join(home, '.nvm/versions/node', version) })),
    rubyWanted: rubyVersion,
    rubies: rubies.filter((v) => /^\d/.test(v)).map((version) => ({ version, path: join(home, '.rbenv/versions', version) }))
  }
}

export interface FolderInfo {
  path: string
  envs: { id: string; label: string }[]
  /** What a new terminal here gets. */
  usual: { id: string; label: string }
  /** Settings files in the folder, by name. */
  files: string[]
  workspace: Workspace
  /** Something in its settings waits for a yes. */
  asks: boolean
  /** Commands worth offering in the folder's settings. */
  ideas: Start[]
}

export async function info(folder: string, home: string, agreed: Agreed | undefined): Promise<FolderInfo> {
  const [found, raw, names, pkg] = await Promise.all([look(folder, home), text(join(folder, FILE)), readdir(folder).catch(() => [] as string[]), text(join(folder, 'package.json'))])
  const workspace = readWorkspace(raw ?? '')
  const all = offers(found)
  const named = all.find((e) => e.label === workspace.environment)
  // Naming programs from inside the folder is as good as a command. It needs the same yes.
  const asks = (workspace.start.length > 0 || (!!named && isInside(named) && agreed?.env !== named.id) || !!workspace.settingsFile) && agreed?.start !== agreement(workspace)
  let scripts: Record<string, unknown> = {}
  try {
    scripts = (JSON.parse(pkg ?? '{}') as { scripts?: Record<string, unknown> }).scripts ?? {}
  } catch {}
  const dev = ['dev', 'start'].find((s) => typeof scripts[s] === 'string')
  const usualOne = usual(found, agreed?.env ?? (named && !asks ? named.id : null))
  return {
    path: folder,
    envs: all.map(({ id, label }) => ({ id, label })),
    usual: { id: usualOne.id, label: usualOne.label },
    files: names.filter(okSettingsFile).sort(),
    workspace, asks,
    ideas: [{ name: 'Claude Code', run: 'claude' }, ...(dev ? [{ name: 'Dev server', run: `npm run ${dev}` }] : [])]
  }
}

/** The environment itself, looked up again each time, since folders change. */
export async function envFor(folder: string, home: string, id: string): Promise<Env> {
  return offers(await look(folder, home)).find((e) => e.id === id) ?? LOGIN
}

/** A settings file's values, on their way to one new shell and nowhere else. */
export async function varsFrom(folder: string, name: string): Promise<Record<string, string>> {
  if (!okSettingsFile(name)) return {}
  const path = join(folder, name)
  const s = await stat(path).catch(() => null)
  return s?.isFile() && s.size < 1024 * 1024 ? envValues((await text(path)) ?? '') : {}
}

export async function saveWorkspace(folder: string, w: Workspace): Promise<void> {
  const path = join(folder, FILE)
  await mkdir(dirname(path), { recursive: true })
  await replaceFile(path, writeWorkspace(w))
}

/**
 * Write to a side file, then rename, so nobody ever reads half a file. A link is
 * followed, and the file keeps its permissions.
 */
export async function replaceFile(path: string, content: string): Promise<void> {
  const real = await realpath(path).catch(() => path)
  const mode = (await stat(real).catch(() => null))?.mode
  const tmp = join(dirname(real), `.${process.pid}.${Date.now().toString(36)}.letfly.tmp`)
  try {
    await writeFile(tmp, content, { mode: mode === undefined ? 0o644 : mode & 0o7777, flag: 'wx' })
    await rename(tmp, real)
  } catch (e) {
    await import('node:fs/promises').then((f) => f.rm(tmp, { force: true }))
    throw e
  }
}
