import { readdir } from 'node:fs/promises'
import { basename } from 'node:path'

const metadata = new Set(['.git', '.hg', '.svn'])
const files = await readdir('.', { recursive: true })
const leaked = files.find(file => metadata.has(basename(file)))
if (leaked) throw new Error('Source control metadata in runtime package: ' + leaked)
