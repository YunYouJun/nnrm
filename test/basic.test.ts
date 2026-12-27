import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execa } from 'execa'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import registries from '../registries.json'

// Set HOME before loading the module that resolves ~/.nnrm/registries.json.
const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'nnrm-')))
const userConfig = path.join(home, '.npmrc')
vi.stubEnv('HOME', home)
vi.stubEnv('USERPROFILE', home)
vi.stubEnv('npm_config_userconfig', userConfig)
vi.stubEnv('NPM_CONFIG_USERCONFIG', userConfig)
vi.stubEnv('npm_config_registry', undefined)
vi.stubEnv('NPM_CONFIG_REGISTRY', undefined)
const { addCustomRegistry, getAllRegistries, getCurrentRegistry, getLocalRegistry, getRegistriesList, removeCustomRegistry, setCurrentRegistry, store } = await import('../src/utils')

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(home, { recursive: true })
})

async function nnrmCommand(cwd: string, ...args: string[]) {
  const { stdout } = await execa('node', [path.resolve('dist/index.js'), ...args], {
    cwd,
    env: { HOME: home, USERPROFILE: home, NO_COLOR: '1' },
  })
  return stdout
}

const customRegistry = {
  name: 'yyj',
  url: 'https://www.yunyoujun.cn',
  urlWithSlash: 'https://www.yunyoujun.cn/',
}

describe('nnrm ls', () => {
  beforeAll(async () => {
    // init
    store.registries = await getAllRegistries()
    store.pkgManager = 'npm'
  })

  const name = 'npm'

  it('command', async () => {
    const stdout = await nnrmCommand(home, 'ls')
    expect(stdout.includes(name) && stdout.includes(registries[name].registry)).toBe(true)
  })

  it('list', async () => {
    const { list } = await getRegistriesList()
    expect(list.includes(name) && list.includes(registries[name].registry)).toBe(true)
  })
})

describe('nnrm use', () => {
  it('use toggle', async () => {
    await setCurrentRegistry('taobao')
    expect(await getCurrentRegistry()).toBe('taobao')
    await setCurrentRegistry('npm')
    expect(await getCurrentRegistry()).toBe('npm')
  })
})

describe('nnrm add', () => {
  it('add', async () => {
    const { name, url, urlWithSlash } = customRegistry
    await addCustomRegistry(name, url)
    store.registries = await getAllRegistries()
    expect(store.registries[name]).toStrictEqual({
      home: urlWithSlash,
      registry: urlWithSlash,
    })
  })

  it('list after add', async () => {
    const { name, url } = customRegistry
    const { inList, list } = await getRegistriesList()
    expect(inList).toBe(true)
    expect(list.includes(name) && list.includes(url)).toBe(true)
  })
})

describe('nnrm remove', () => {
  it('utils', async () => {
    expect(store.registries[customRegistry.name]).not.toBeUndefined()
    await removeCustomRegistry(customRegistry.name)
    store.registries = await getAllRegistries()
    expect(store.registries[customRegistry.name]).toBeUndefined()
  })
})

describe('nnrm local registry', () => {
  beforeAll(async () => {
    store.registries = await getAllRegistries()
    store.pkgManager = 'npm'
  })

  async function createTmpDir(npmrc?: string) {
    const dir = await fs.mkdtemp(path.join(home, 'project-'))
    if (npmrc !== undefined)
      await fs.writeFile(path.join(dir, '.npmrc'), npmrc)
    return dir
  }

  it('no .npmrc', async () => {
    expect(await getLocalRegistry(await createTmpDir())).toBeUndefined()
  })

  it('.npmrc without registry', async () => {
    expect(await getLocalRegistry(await createTmpDir('save-exact=true\n'))).toBeUndefined()
  })

  it('.npmrc with known registry', async () => {
    const dir = await createTmpDir(`save-exact=true\nregistry=${registries.taobao.registry}\n`)
    expect(await getLocalRegistry(dir)).toBe('taobao')
  })

  it('.npmrc with unknown registry', async () => {
    const dir = await createTmpDir('registry=https://example.com/npm')
    expect(await getLocalRegistry(dir)).toBe('https://example.com/npm')
  })

  it('creates only the project config and reports the default global registry', async () => {
    await fs.rm(userConfig, { force: true })
    const dir = await createTmpDir()
    const output = await nnrmCommand(dir, 'use', 'taobao', '-l')
    expect(output).toMatch(/\* npm .* \(global\)/)
    expect(output).toMatch(/\* taobao .* \(local\)/)
    expect(await getLocalRegistry(dir)).toBe('taobao')
    await expect(fs.access(userConfig)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('shows the updated global registry alongside the project override', async () => {
    const dir = await createTmpDir(`registry=${registries.taobao.registry}\n`)
    const output = await nnrmCommand(dir, 'use', 'tencent')
    expect(output).toMatch(/\* tencent .* \(global\)/)
    expect(output).toMatch(/\* taobao .* \(local\)/)
    expect(await getLocalRegistry(dir)).toBe('taobao')
    expect(await nnrmCommand(home, 'ls')).not.toContain('local)')
  })

  it('appends a missing registry, preserves other settings and combines identical markers', async () => {
    await fs.writeFile(userConfig, `registry=${registries.npm.registry}\n`)
    const original = '@scope:registry=https://example.com/\r\nsave-exact=true'
    const dir = await createTmpDir(original)
    expect(await nnrmCommand(dir, 'ls')).not.toContain('(global)')
    expect(await nnrmCommand(dir, 'use', 'npm', '-l')).toMatch(/\* npm .* \(global, local\)/)
    expect(await fs.readFile(path.join(dir, '.npmrc'), 'utf8')).toBe(`${original}\r\nregistry=${registries.npm.registry}\r\n`)
  })

  it('uses the last registry and replaces a spaced assignment without adding duplicates', async () => {
    const dir = await createTmpDir('registry=https://example.org/\n  registry = "https://registry.npmmirror.com" # mirror\n')
    expect(await getLocalRegistry(dir)).toBe('taobao')
    expect(await nnrmCommand(dir, 'use', 'yarn', '--local')).toMatch(/\* yarn .* \(local\)/)
    expect(await fs.readFile(path.join(dir, '.npmrc'), 'utf8')).toBe(`registry=https://example.org/\n  registry = ${registries.yarn.registry} # mirror\n`)
  })
})
