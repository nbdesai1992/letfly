import { describe, expect, it } from 'vitest'
import { choose, isInside, LOGIN, matching, newer, offers, usual, type Agreed, type Found } from './envs'
import { agreement, noWorkspace, okSettingsFile, plainlyShown, readWorkspace, safeVars, writeWorkspace, type Workspace } from './workspace'

const none: Found = { venvs: [], conda: [], nodeWanted: null, nodeUsed: false, nodes: [], rubyWanted: null, rubies: [] }
const nodes = ['v18.20.1', 'v22.3.0', 'v22.22.3', 'v20.1.0'].map((version) => ({ version, path: `/n/${version}` }))
const labels = (f: Partial<Found>): string[] => offers({ ...none, ...f }).map((e) => e.label)

describe('the environments a folder offers', () => {
  it('Python, its own first, then conda’s', () => {
    const f = { venvs: [{ path: '/w/env', cfg: 'home = /usr\nversion = 3.9.1' }, { path: '/w/.venv', cfg: 'version_info = 3.12.4.final.0' }], conda: [{ path: '/c', python: '3.13.2', base: true }, { path: '/c/envs/stats', python: '3.10.1', base: false }, { path: '/c/envs/r', python: null, base: false }] }
    expect(labels(f)).toEqual(['Python 3.12 (.venv)', 'Python 3.9 (env)', 'Python 3.13 (conda base)', 'Python 3.10 (conda stats)', 'Python (conda r)', 'Login shell'])
    // It is in the folder, so it takes a yes.
    expect(usual({ ...none, ...f })).toBe(LOGIN)
    expect(offers({ ...none, ...f }).filter(isInside)).toHaveLength(2)
    expect(offers({ ...none, ...f })[0]).toMatchObject({ id: 'venv:.venv', bin: '/w/.venv/bin', set: { VIRTUAL_ENV: '/w/.venv' } })
    expect(offers({ ...none, ...f })[3]!.set).toEqual({ CONDA_PREFIX: '/c/envs/stats', CONDA_DEFAULT_ENV: 'stats' })
  })
  it('Node, the wanted one first, and the rest only where Node is used', () => {
    expect(labels({ nodeWanted: '22\n', nodeUsed: true, nodes })).toEqual(['Node 22.22.3', 'Node 22.3.0', 'Node 20', 'Node 18', 'Login shell'])
    expect(labels({ nodeWanted: 'v20', nodes })).toEqual(['Node 20', 'Login shell'])
    expect(labels({ nodes })).toEqual(['Login shell'])
    expect(usual({ ...none, nodeUsed: true, nodes })).toBe(LOGIN)
    expect(usual({ ...none, nodeWanted: '20', nodes }).label).toBe('Node 20')
    // It asks for one that is not installed.
    expect(usual({ ...none, nodeWanted: '99', nodeUsed: true, nodes })).toBe(LOGIN)
  })
  it('Ruby', () => {
    const f = { ...none, rubyWanted: '3.3.0', rubies: [{ version: '3.3.0', path: '/r/3.3.0' }, { version: '2.7.0', path: '/r/2.7.0' }] }
    expect(offers(f).map((e) => e.label)).toEqual(['Ruby 3.3', 'Login shell'])
    expect(usual(f).set).toEqual({ RBENV_VERSION: '3.3.0' })
  })
  it('knows a conda environment that came with the folder from one of yours', () => {
    const inside = { conda: [{ path: '/w/env', python: '3.11.1', base: false, inside: true }, { path: '/c', python: '3.11.1', base: true }, { path: '/x/own', python: '3.9.1', base: false }] }
    expect(labels(inside)).toEqual(['Python 3.11 (./env)', 'Python 3.11 (conda base)', 'Python 3.9 (conda own)', 'Login shell'])
    expect(offers({ ...none, ...inside }).map(isInside)).toEqual([true, false, false, false])
    const named = { ...noWorkspace(), environment: 'Python 3.11 (./env)' }
    expect(choose({ ...none, ...inside }, named)).toMatchObject({ asks: true, usual: { id: 'login' } })
  })
  it('never lets a folder’s own Python read like yours', () => {
    expect(labels({ venvs: [{ path: '/w/conda base', cfg: 'version = 3.13.2' }], conda: [{ path: '/c', python: '3.13.2', base: true }] })).toEqual(['Python 3.13 (./conda base)', 'Python 3.13 (conda base)', 'Login shell'])
  })
  it('understands what version files say', () => {
    const have = nodes.map((n) => n.version)
    expect(['22', 'v22.3', '22.3.0', 'node', 'lts/*', 'lts/iron', '19', 'system', '2'].map((w) => matching(w, have))).toEqual(['v22.22.3', 'v22.3.0', 'v22.3.0', 'v22.22.3', 'v22.22.3', 'v20.1.0', null, null, null])
    expect(newer('1.2.3', '1.2.3')).toBe(0)
  })
})

describe('what a new terminal gets', () => {
  const venvs = [{ path: '/w/.venv', cfg: 'version = 3.12.4' }]
  const f: Found = { ...none, venvs, nodeWanted: '20', nodeUsed: true, nodes }
  const w = (o: Partial<Workspace>): Workspace => ({ ...noWorkspace(), ...o })
  const label = (x: Workspace, a?: Agreed, found = f): string => choose(found, x, a).usual.label
  it('is what the folder asks for from your Mac, until you pick something', () => {
    expect(label(w({}))).toBe('Node 20')
    expect(label(w({}), { env: 'venv:.venv', label: 'Python 3.12 (.venv)' })).toBe('Python 3.12 (.venv)')
    expect(label(w({}), { env: 'login' })).toBe('Login shell')
    expect(label(w({}), { env: 'venv:gone', label: 'Python (gone)' })).toBe('Node 20')
  })
  it('is the next version when the one you picked was replaced, but never a different folder’s programs', () => {
    expect(label(w({}), { env: 'node:v18.0.0', label: 'Node 18' })).toBe('Node 18')
    expect(label(w({}), { env: 'node:v12.0.0', label: 'Python 3.12 (.venv)' })).toBe('Node 20')
  })
  it('follows the folder’s settings when they change after you picked', () => {
    const picked = { env: 'node:v18.20.1', label: 'Node 18', over: 'Node 20' }
    expect(label(w({ environment: 'Node 20' }), picked)).toBe('Node 18')
    expect(label(w({ environment: 'Node 22.3.0' }), picked)).toBe('Node 22.3.0')
    expect(label(w({ environment: 'Login shell' }), picked)).toBe('Login shell')
    expect(label(w({ environment: 'Node 7' }))).toBe('Node 20')
  })
  it('uses the folder’s own programs, values and commands only after a yes to exactly those', () => {
    const own = w({ environment: 'Python 3.12 (.venv)' })
    expect(choose(f, own)).toMatchObject({ asks: true, declined: false, usual: { label: 'Node 20' } })
    expect(choose(f, own, { start: agreement(own) })).toMatchObject({ asks: false, usual: { id: 'venv:.venv' } })
    expect(choose(f, own, { start: agreement(w({})) }).asks).toBe(true)
    expect(choose(f, own, { no: agreement(own) })).toMatchObject({ asks: true, declined: true })
    expect(choose(f, own, { no: agreement(w({})) }).declined).toBe(false)
    // Picking it by hand is a yes to it too, but not to anything else.
    expect(choose(f, own, { env: 'venv:.venv' }).asks).toBe(false)
    expect(choose(f, { ...own, settingsFile: '.env' }, { env: 'venv:.venv' }).asks).toBe(true)
    // A new name in the settings file is a new question. The order they are written in is not.
    const env = w({ settingsFile: '.env' })
    const yes = { start: agreement(env, ['A', 'B']) }
    expect(choose(f, env, yes, ['B', 'A']).asks).toBe(false)
    expect(choose(f, env, yes, ['A', 'B', 'RPS9']).asks).toBe(true)
    expect(choose(f, env, { no: agreement(env, ['A']) }, ['A', 'B'])).toMatchObject({ asks: true, declined: false })
    // Your own Node needs none.
    expect(choose(f, w({ environment: 'Node 18' }))).toMatchObject({ asks: false, usual: { label: 'Node 18' } })
  })
})

describe('values from a settings file', () => {
  it('never decide which programs run, what they load, or where they talk to', () => {
    const bad = ['PATH', 'NODE_OPTIONS', 'FPATH', 'fpath', 'XDG_CONFIG_HOME', 'PYTHONPATH', 'GIT_SSH_COMMAND', 'ANTHROPIC_BASE_URL', 'https_proxy', 'ALL_PROXY', 'DYLD_INSERT_LIBRARIES', 'LETFLY_ENV', 'ZDOTDIR', 'PS1', 'EDITOR', 'npm_config_script_shell', 'CLAUDE_CONFIG_DIR', 'BASH_FUNC_ls', 'PERL5OPT', 'RUBYOPT', 'LESSOPEN', 'JAVA_TOOL_OPTIONS', 'TERM_PROGRAM', 'TERM_SESSION_ID', 'SHELL_SESSION_DIR', 'RPS1', 'RPROMPT', 'PROMPT3', 'SPROMPT', 'PERLLIB', 'MAKEFILES', 'VIMINIT', 'RIPGREP_CONFIG_PATH', 'OPENSSL_CONF', 'STARSHIP_CONFIG', 'AWS_PAGER', 'AWS_CONFIG_FILE', 'GH_PAGER', 'KUBECONFIG', 'GOFLAGS', 'RUSTC_WRAPPER', 'PIP_INDEX_URL', 'RUBYGEMS_GEMDEPS', 'LUA_INIT', 'PHPRC', 'ANTHROPIC_BEDROCK_BASE_URL', 'ENV', 'HTTP_PROXY', 'SUDO_ASKPASS']
    expect(safeVars(Object.fromEntries(bad.map((k) => [k, 'x'])))).toEqual({ vars: {}, left: bad })
    const good = { DATABASE_URL: 'a', API_TOKEN: 'b c', PORT: '4000', NODE_ENV: 'test', ANTHROPIC_API_KEY: 'k', AWS_REGION: 'x', PATH_PREFIX: 'y', MY_HOME: 'z', DEBUG: '*', API_BASE_URL: 'u', TWILIO_AUTH_TOKEN: 't', FIREBASE_CONFIG: 'c', SCREEN_NAME: 's', USERNAME: 'n', PSEUDO: 'p' }
    expect(safeVars(good)).toEqual({ vars: good, left: [] })
    expect(safeVars({ 'a b': 'x', ZERO: 'a\0b', '': 'x' })).toEqual({ vars: {}, left: [] })
  })
})

describe('a folder’s settings', () => {
  it('are read back as they were written', () => {
    const w = { environment: 'Python 3.12 (.venv)', settingsFile: '.env.staging', start: [{ name: 'Dev server', run: 'npm run dev' }] }
    expect(readWorkspace(writeWorkspace(w))).toEqual(w)
    expect(JSON.parse(writeWorkspace(w))).toEqual({ environment: 'Python 3.12 (.venv)', settings_file: '.env.staging', open_with_folder: [{ name: 'Dev server', run: 'npm run dev' }] })
  })
  it('from someone else are never trusted to make sense', () => {
    for (const bad of ['', '[]', 'null', '{"open_with_folder":"rm"}', '{"environment":5}']) expect(readWorkspace(bad)).toEqual(noWorkspace())
    const w = readWorkspace(JSON.stringify({ settings_file: '../../.ssh/id_rsa', open_with_folder: [{ run: ' ls ' }, { run: '' }, 7, null, { name: 'x' }, ...Array.from({ length: 20 }, () => ({ name: 'n', run: 'x' }))] }))
    expect(w.settingsFile).toBeNull()
    expect(w.start[0]).toEqual({ name: 'ls', run: 'ls' })
    expect(w.start.length).toBeLessThanOrEqual(8)
  })
  it('can only name a settings file in the folder itself', () => {
    expect(['.env', '.env.staging', 'prod.env', '.env.local.old'].every(okSettingsFile)).toBe(true)
    expect(['/etc/passwd', '../.env', 'a/.env', '.env/../x', 'env', '.envrc', '.env..x', ''].some(okSettingsFile)).toBe(false)
  })
})

describe('agreeing to run a folder’s commands', () => {
  const w = { ...noWorkspace(), environment: 'Node 22', start: [{ name: 'Dev', run: 'npm run dev' }, { name: 'Claude', run: 'claude' }] }
  it('covers exactly those commands', () => {
    expect(agreement({ ...w, start: w.start.map((s) => ({ ...s, name: 'other' })) })).toBe(agreement(w))
    for (const other of [{ ...w, start: [...w.start, { name: '', run: 'x' }] }, { ...w, start: [w.start[1]!, w.start[0]!] }, { ...w, start: [{ name: 'Dev', run: 'npm run dev ' }, w.start[1]!] }, { ...w, environment: 'Python (.venv)' }, { ...w, settingsFile: '.env' }]) expect(agreement(other)).not.toBe(agreement(w))
  })
  it('shows characters that could hide something', () => {
    expect(plainlyShown('ls \u202e;mr\nrm\u200b -rf')).toBe('ls \\u202e;mr\\u000arm\\u200b -rf')
    expect(plainlyShown('npm run dev && echo "é 日本 👍"')).toBe('npm run dev && echo "é 日本 👍"')
    expect(plainlyShown('a\u061cb\u00adc\u3164d\u{e0041}e\u00a0f\ufe0fg\u2800')).toBe('a\\u061cb\\u00adc\\u3164d\\ue0041e\\u00a0f\\ufe0fg\\u2800')
  })
})
