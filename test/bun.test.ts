import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execa } from 'execa'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import registries from '../registries.json'
import { getBunRegistry, setBunRegistry } from '../src/utils/bun'

let cwd: string
let globalFile: string
let localFile: string

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.resolve('node_modules/brm-'))
  globalFile = path.join(cwd, '.bunfig.toml')
  localFile = path.join(cwd, 'bunfig.toml')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(cwd, { recursive: true, force: true })
})

async function brm(...args: string[]) {
  const { stdout } = await execa('node', [path.resolve('dist/brm.js'), ...args], {
    cwd,
    env: { HOME: cwd, USERPROFILE: cwd, XDG_CONFIG_HOME: '', NO_COLOR: '1' },
  })
  return stdout
}

it('defaults to npm and toggles the global Bun registry', async () => {
  expect(await brm('ls')).toContain('* npm ')
  expect(await brm('use', 'taobao')).toContain('* taobao ')
  expect(await fs.readFile(globalFile, 'utf8')).toBe(`[install]\nregistry = "${registries.taobao.registry}"\n`)
  expect(await brm('use', 'npm')).toContain('* npm ')
  expect(await brm('ls')).toContain('* npm ')
})

it('ignores a project .npmrc when listing Bun registries', async () => {
  const project = path.join(cwd, 'project')
  await fs.mkdir(project)
  await fs.writeFile(path.join(project, '.npmrc'), `registry=${registries.yarn.registry}\n`)
  await fs.writeFile(globalFile, `[install]\nregistry = "${registries.taobao.registry}"\n`)
  const { stdout } = await execa('node', [path.resolve('dist/brm.js'), 'ls'], {
    cwd: project,
    env: { HOME: cwd, USERPROFILE: cwd, XDG_CONFIG_HOME: '', NO_COLOR: '1' },
  })
  expect(stdout).toContain('* taobao ')
  expect(stdout).not.toContain('* yarn ')
  expect(stdout).not.toContain('(global)')
})

it('reads a quoted URL without trailing slash and preserves comments and other tables', async () => {
  const original = [
    '# config',
    '[install] # packages',
    '  registry = \'https://registry.npmmirror.com\' # mirror',
    'exact = true',
    '[install.scopes]',
    'registry = "https://example.org/"',
    '',
  ].join('\r\n')
  await fs.writeFile(globalFile, original)
  expect(await brm('ls')).toContain('* taobao ')
  await brm('use', 'npm')
  expect(await fs.readFile(globalFile, 'utf8')).toBe(
    original.replace('\'https://registry.npmmirror.com\'', JSON.stringify(registries.npm.registry)),
  )
})

it('inserts a local registry and keeps it ahead of global changes', async () => {
  await fs.writeFile(localFile, '[install]\n# registry = "old"\n[test]\ncoverage = true')
  await brm('use', 'taobao')
  expect(await brm('ls')).toContain('* taobao ')
  await brm('use', 'yarn', '-l')
  expect(await brm('use', 'npm')).toContain('* yarn ')
  expect(await fs.readFile(localFile, 'utf8')).toBe(
    `[install]\nregistry = "${registries.yarn.registry}"\n# registry = "old"\n[test]\ncoverage = true`,
  )
  expect(await fs.readFile(globalFile, 'utf8')).toContain(registries.npm.registry)
})

it('appends a missing install table for a custom registry', async () => {
  await fs.writeFile(localFile, '[test]\ncoverage = true\n')
  await brm('add', 'custom', 'https://example.org')
  expect(await brm('use', 'custom', '--local')).toContain('* custom ')
  expect(await fs.readFile(localFile, 'utf8')).toBe(
    '[test]\ncoverage = true\n\n[install]\nregistry = "https://example.org/"\n',
  )
})

it('creates and reads the global file under an absolute XDG_CONFIG_HOME', async () => {
  const config = path.join(cwd, 'config')
  vi.stubEnv('XDG_CONFIG_HOME', config)
  await setBunRegistry(registries.yarn.registry)
  expect(await getBunRegistry()).toBe(registries.yarn.registry)
  expect(await fs.readFile(path.join(config, '.bunfig.toml'), 'utf8')).toContain(registries.yarn.registry)
})

it('refuses to overwrite an inline registry object', async () => {
  vi.stubEnv('XDG_CONFIG_HOME', cwd)
  const original = '[install]\nregistry = { url = "https://example.org/" }'
  await fs.writeFile(globalFile, original)
  await expect(setBunRegistry(registries.npm.registry)).rejects.toThrow('Expected a string')
  expect(await fs.readFile(globalFile, 'utf8')).toBe(original)
})

it.each([
  ['[install]', '"registry"'],
  ['["install"]', '\'registry\''],
  ['[\'install\']', 'registry'],
])('updates %s %s without duplicating a TOML key', async (header, key) => {
  const original = `${header} # packages\n  ${key} = "https://registry.npmmirror.com/" # mirror\n`
  await fs.writeFile(localFile, original)
  expect(await brm('ls')).toContain('* taobao ')
  await brm('use', 'npm', '--local')
  expect(await fs.readFile(localFile, 'utf8')).toBe(
    original.replace('https://registry.npmmirror.com/', registries.npm.registry),
  )
})
