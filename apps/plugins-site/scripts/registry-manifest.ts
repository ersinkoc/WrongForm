import { execFile } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { parsePluginManifest } from '@wrongform/kernel'
import type { RegistryEntry } from '../src/catalog.ts'

const run = promisify(execFile)
const maxUnpackedBytes = 32 * 1024 * 1024
const maxManifestBytes = 128 * 1024

export async function inspectRegistryManifest(bytes: Uint8Array, digest: string, version: string): Promise<NonNullable<RegistryEntry['manifest']>> {
  const expected = Buffer.from(digest, 'hex')
  const actual = createHash('sha512').update(bytes).digest()
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error('npm archive integrity mismatch')

  const archive = gunzipSync(bytes, { maxOutputLength: maxUnpackedBytes })
  const result = run('tar', ['-xOf', '-', '--', 'package/dist/plugin.json'], {
    env: { PATH: process.env.PATH }, timeout: 5_000, maxBuffer: maxManifestBytes,
  })
  result.child.stdin?.on('error', () => {})
  result.child.stdin?.end(archive)
  const manifest = parsePluginManifest(JSON.parse((await result).stdout))
  if (manifest.version !== version) throw new Error('Distribution manifest has a different version')
  return {
    title: manifest.displayName, description: manifest.description, engine: manifest.engine,
    contributions: manifest.contributes, permissions: manifest.permissions,
  }
}
