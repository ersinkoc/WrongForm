import { readdir } from 'node:fs/promises'
import { url as inspectorUrl } from 'node:inspector'
import { basename, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

if (process.env.NODE_ENV !== 'production') throw new Error('Runtime package must use Node production mode')
const nodeOptions = (process.env.NODE_OPTIONS ?? '').split(/\s+/u)
if (!nodeOptions.includes('--disable-sigusr1')) throw new Error('Signal-activated inspection must be disabled')
if (['DEBUG', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'PWDEBUG'].some(name => process.env[name])) {
  throw new Error('Debug logging or Playwright debugging is configured in the runtime package')
}
if (inspectorUrl()) throw new Error('The Node inspector is active at startup')
process.kill(process.pid, 'SIGUSR1')
await delay(100)
if (inspectorUrl()) throw new Error('The Node inspector activated after SIGUSR1')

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
