import { promises as fs } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import registries from '../../registries.json'

function bunfigPath(local: boolean) {
  if (local)
    return path.resolve('bunfig.toml')

  const { XDG_CONFIG_HOME, HOME, USERPROFILE } = process.env
  const dir = XDG_CONFIG_HOME && path.isAbsolute(XDG_CONFIG_HOME) ? XDG_CONFIG_HOME : HOME || USERPROFILE
  return path.join(dir, '.bunfig.toml')
}

async function readBunfig(file: string) {
  try {
    return await fs.readFile(file, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return ''
    throw error
  }
}

// Keep the original lines so changing one value leaves comments and other tables intact.
function parseBunfig(text: string) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(newline)
  const section = lines.findIndex(line => /^\s*\[\s*(?:install|"install"|'install')\s*\]\s*(?:#.*)?$/.test(line))
  if (section !== -1) {
    for (let i = section + 1; i < lines.length; i++) {
      const line = lines[i]
      if (/^\s*\[/.test(line))
        break
      if (!/^\s*(?:registry|"registry"|'registry')\s*=/.test(line))
        continue

      const match = line.match(/^(\s*(?:registry|"registry"|'registry')\s*=\s*)("(?:[^"\\]|\\.)*"|'[^']*')(\s*(?:#.*)?)$/)
      if (!match)
        throw new Error('Expected a string for [install] registry in bunfig.toml')

      const [, prefix, value, suffix] = match
      const registry: string = value.startsWith('"') ? JSON.parse(value) : value.slice(1, -1)
      return { lines, newline, section, entry: { index: i, prefix, registry, suffix } }
    }
  }
  return { lines, newline, section }
}

export async function getBunRegistry() {
  for (const local of [true, false]) {
    const { entry } = parseBunfig(await readBunfig(bunfigPath(local)))
    if (entry)
      return entry.registry
  }
  return registries.npm.registry
}

export async function setBunRegistry(url: string, local = false) {
  const file = bunfigPath(local)
  const text = await readBunfig(file)
  const { lines, newline, section, entry } = parseBunfig(text)
  const value = JSON.stringify(url)
  if (entry) {
    lines[entry.index] = entry.prefix + value + entry.suffix
  }
  else if (section !== -1) {
    lines.splice(section + 1, 0, `registry = ${value}`)
  }
  else {
    if (!text)
      lines.pop()
    else if (!text.endsWith(newline))
      lines.push('')
    lines.push('[install]', `registry = ${value}`, '')
  }

  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, lines.join(newline))
}
