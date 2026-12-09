import { readdir } from 'node:fs/promises'
import { basename, sep } from 'node:path'

const metadata = new Set(['.git', '.hg', '.svn'])
const files = await readdir('.', { recursive: true })
const leaked = files.find(file => metadata.has(basename(file)))
if (leaked) throw new Error('Source control metadata in runtime package: ' + leaked)

const testDirectories = new Set(['test', 'tests', '__tests__'])
const testFile = /\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/u
for (const file of files) {
  const parts = file.split(sep)
  const dependency = parts.lastIndexOf('node_modules')
  if (dependency !== -1 && parts[dependency + 1] !== '@wrongform') continue
  const packagePath = dependency === -1 ? parts : parts.slice(dependency + 3)
  if (packagePath.some(part => testDirectories.has(part)) || testFile.test(packagePath.at(-1) ?? '')) {
    throw new Error('First-party test in runtime package: ' + file)
  }
}
