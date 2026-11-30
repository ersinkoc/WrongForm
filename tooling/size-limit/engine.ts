import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const maximum = 25_000
const artifact = new URL('../../packages/engine/dist/index.js', import.meta.url)
const bytes = gzipSync(readFileSync(artifact)).byteLength
process.stdout.write(`Engine ESM gzip: ${bytes} B (limit < ${maximum} B)\n`)
if (bytes >= maximum) process.exitCode = 1
