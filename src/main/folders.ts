import { execFile } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { access, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { choose, LOGIN, offers, type Agreed, type Env, type Found } from '../core/envs'
import { FILE, okSettingsFile, readWorkspace, safeVars, writeWorkspace, type Start, type Workspace } from '../core/workspace'
import { envValues } from '../core/files'

/** Small ordinary files only. A pipe or a device in someone's folder would be waited on for ever. */
const text = async (p: string): Promise<string | null> => {
  const s = await stat(p).catch(() => null)
  return s?.isFile() && s.size < 1024 * 1024 ? readFile(p, 'utf8').catch(() => null) : null
}
const truly = (p: string): Promise<string> => realpath(p).catch(() => p)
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
            // One that was made inside this folder came with it, however it is written in the list. Your home folder is yours.
            const inside = folder !== home && `${await truly(path)}/`.startsWith(`${await truly(folder)}/`)
            return { path, python: meta.map((m) => /^python-(\d+\.\d+[\d.]*)-/.exec(m)?.[1]).find(Boolean) ?? null, base: !inside && existsSync(join(path, 'condabin')), inside }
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
  envs: { id: string; label: string; inside?: true }[]
  /** What a new terminal here gets. */
  usual: { id: string; label: string }
  /** Settings files in the folder, by name. */
  files: string[]
  /** The names each of them sets, and the ones it never gets to. Never a value. */
  vars: Record<string, { names: string[]; left: string[] }>
  workspace: Workspace
  /** Something in its settings waits for a yes, and whether you have already said not now to exactly this. */
  asks: boolean
  declined: boolean
  /** Commands worth offering in the folder's settings. */
  ideas: Start[]
}

const namesIn = (vars: Record<string, { vars: Record<string, string> }>, w: Workspace): string[] => Object.keys((w.settingsFile && vars[w.settingsFile]?.vars) || {})

export async function info(folder: string, home: string, agreed: Agreed | undefined): Promise<FolderInfo> {
  const [found, raw, names, pkg] = await Promise.all([look(folder, home), text(join(folder, FILE)), readdir(folder).catch(() => [] as string[]), text(join(folder, 'package.json'))])
  const workspace = readWorkspace(raw ?? '')
  const files = names.filter(okSettingsFile).sort().slice(0, 40)
  const vars = Object.fromEntries(await Promise.all(files.map(async (f) => [f, safeVars(await varsFrom(folder, f))] as const)))
  const { usual, asks, declined } = choose(found, workspace, agreed, namesIn(vars, workspace))
  let scripts: Record<string, unknown> = {}
  try {
    scripts = (JSON.parse(pkg ?? '{}') as { scripts?: Record<string, unknown> }).scripts ?? {}
  } catch {}
  const dev = ['dev', 'start'].find((s) => typeof scripts[s] === 'string')
  return {
    path: folder,
    envs: offers(found).map(({ id, label, inside }) => ({ id, label, ...(inside ? { inside } : {}) })),
    usual: { id: usual.id, label: usual.label },
    files,
    vars: Object.fromEntries(Object.entries(vars).map(([f, v]) => [f, { names: Object.keys(v.vars), left: v.left }])),
    workspace, asks, declined,
    ideas: [{ name: 'Claude Code', run: 'claude' }, ...(dev ? [{ name: 'Dev server', run: `npm run ${dev}` }] : [])]
  }
}

/** The environment itself, looked up again each time, since folders change. */
export async function envFor(folder: string, home: string, id: string): Promise<Env> {
  return offers(await look(folder, home)).find((e) => e.id === id) ?? LOGIN
}

/** A settings file's values, on their way to one new shell and nowhere else. */
export async function varsFrom(folder: string, name: string): Promise<Record<string, string>> {
  return okSettingsFile(name) ? envValues((await text(join(folder, name))) ?? '') : {}
}

export async function saveWorkspace(folder: string, w: Workspace): Promise<void> {
  const path = join(folder, FILE)
  // A link here would lead this somewhere else, such as over one of your own files.
  for (const p of [dirname(path), path]) if ((await lstat(p).catch(() => null))?.isSymbolicLink()) throw new Error(`${FILE} leads somewhere else in this folder, so it was left alone.`)
  await mkdir(dirname(path), { recursive: true })
  await replaceFile(path, writeWorkspace(w))
}

/**
 * Write to a side file, then rename, so nobody ever reads half a file. A link is
 * followed, and the file keeps its permissions, tags and everything else about it.
 */
export async function replaceFile(path: string, content: string | Uint8Array): Promise<void> {
  const real = await realpath(path).catch(() => path)
  const there = await stat(real).catch(() => null)
  if (there) await access(real, constants.W_OK).catch(() => Promise.reject(new Error('This file is read-only, so it was not changed.')))
  const tmp = join(dirname(real), `.${process.pid}.${Date.now().toString(36)}.letfly.tmp`)
  try {
    if (there) await new Promise<void>((ok, no) => execFile('/bin/cp', ['-p', real, tmp], (e) => (e ? no(e) : ok())))
    await writeFile(tmp, content, there ? {} : { mode: 0o644, flag: 'wx' })
    await rename(tmp, real)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
}
