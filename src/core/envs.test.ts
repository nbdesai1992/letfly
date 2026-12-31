import { describe, expect, it } from 'vitest'
import { isInside, LOGIN, matching, newer, offers, usual, type Found } from './envs'
import { agreement, noWorkspace, okSettingsFile, plainlyShown, readWorkspace, writeWorkspace } from './workspace'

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
    expect(usual({ ...none, ...f }, 'venv:.venv')).toMatchObject({ id: 'venv:.venv', bin: '/w/.venv/bin', set: { VIRTUAL_ENV: '/w/.venv' } })
    expect(offers({ ...none, ...f })[3]!.set).toEqual({ CONDA_PREFIX: '/c/envs/stats', CONDA_DEFAULT_ENV: 'stats' })
  })
  it('Node, the wanted one first, and the rest only where Node is used', () => {
    expect(labels({ nodeWanted: '22\n', nodeUsed: true, nodes })).toEqual(['Node 22.22.3', 'Node 22.3.0', 'Node 20', 'Node 18', 'Login shell'])
    expect(labels({ nodeWanted: 'v20', nodes })).toEqual(['Node 20', 'Login shell'])
    expect(labels({ nodes })).toEqual(['Login shell'])
    expect(usual({ ...none, nodeUsed: true, nodes })).toBe(LOGIN)
    expect(usual({ ...none, nodeWanted: '20', nodes }).label).toBe('Node 20')
    expect(usual({ ...none, nodeWanted: '20', nodes, nodeUsed: true }, 'node:v18.20.1').label).toBe('Node 18')
    expect(usual({ ...none, nodeWanted: '20', nodes }, 'venv:gone').label).toBe('Node 20')
    // It asks for one that is not installed.
    expect(usual({ ...none, nodeWanted: '99', nodeUsed: true, nodes })).toBe(LOGIN)
  })
  it('Ruby', () => {
    const f = { ...none, rubyWanted: '3.3.0', rubies: [{ version: '3.3.0', path: '/r/3.3.0' }, { version: '2.7.0', path: '/r/2.7.0' }] }
    expect(offers(f).map((e) => e.label)).toEqual(['Ruby 3.3', 'Login shell'])
    expect(usual(f).set).toEqual({ RBENV_VERSION: '3.3.0' })
  })
  it('understands what version files say', () => {
    const have = nodes.map((n) => n.version)
    expect(['22', 'v22.3', '22.3.0', 'node', 'lts/*', 'lts/iron', '19', 'system', '2'].map((w) => matching(w, have))).toEqual(['v22.22.3', 'v22.3.0', 'v22.3.0', 'v22.22.3', 'v22.22.3', 'v20.1.0', null, null, null])
    expect(newer('1.2.3', '1.2.3')).toBe(0)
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
    expect(plainlyShown('npm run dev && echo "é"')).toBe('npm run dev && echo "é"')
  })
})
