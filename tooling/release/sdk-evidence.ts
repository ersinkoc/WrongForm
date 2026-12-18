import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { v } from '@oxog/vld'

const version = '1.0.0'
const manifestName = 'sdk-release.json'
const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const identity = v.strictObject({
  headSha: v.string().regex(/^[0-9a-f]{40}$/u),
  ciRunId: v.number().int().positive(),
})
const evidence = v.strictObject({
  ...identity.shape,
  version: v.literal(version),
  archives: v.strictObject({ schema: sha256, engine: sha256, 'plugin-sdk': sha256 }),
})

function archiveDigests(directory: string) {
  function digest(name: 'schema' | 'engine' | 'plugin-sdk') {
    const bytes = readFileSync(join(directory, `wrongform-${name}-${version}.tgz`))
    if (bytes.length === 0) throw new Error(`Empty ${name} archive`)
    return createHash('sha256').update(bytes).digest('hex')
  }
  return { schema: digest('schema'), engine: digest('engine'), 'plugin-sdk': digest('plugin-sdk') }
}

export function writeSdkEvidence(directory: string, headSha: string, ciRunId: number) {
  const source = identity.parse({ headSha, ciRunId })
  const manifest = { ...source, version, archives: archiveDigests(directory) }
  writeFileSync(join(directory, manifestName), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
}

export function verifySdkEvidence(directory: string | undefined, candidate: string, runId: number | undefined) {
  if (!directory) return { state: 'missing' as const }
  let contents: string
  try {
    contents = readFileSync(join(directory, manifestName), 'utf8')
  } catch (error) {
    const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
    return { state: missing ? 'missing' as const : 'invalid' as const }
  }
  try {
    const manifest = evidence.parse(JSON.parse(contents))
    if (manifest.headSha !== candidate || manifest.ciRunId !== runId) return { state: 'invalid' as const }
    const digests = archiveDigests(directory)
    if (digests.schema !== manifest.archives.schema || digests.engine !== manifest.archives.engine ||
        digests['plugin-sdk'] !== manifest.archives['plugin-sdk']) return { state: 'invalid' as const }
    return { state: 'passed' as const, version: manifest.version, archives: digests }
  } catch {
    return { state: 'invalid' as const }
  }
}

if (import.meta.main) {
  const [directory, commit, run, ...extra] = process.argv.slice(2)
  if (!directory || !commit || !run || extra.length) {
    throw new Error('Usage: node tooling/release/sdk-evidence.ts ARCHIVES_DIR COMMIT CI_RUN_ID')
  }
  writeSdkEvidence(directory, commit, Number(run))
}
