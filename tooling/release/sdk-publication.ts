import { createHash } from 'node:crypto'
import { statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { verifySdkEvidence } from './sdk-evidence.ts'

const registry = 'https://registry.npmjs.org'
const packageVersion = v.object({
  name: v.string(), version: v.string(), dist: v.object({
    tarball: v.string(), integrity: v.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/u),
  }),
})

async function archiveHashes(response: Response, expectedBytes: number) {
  if (!response.body) return undefined
  const reader = response.body.getReader()
  const sha256 = createHash('sha256')
  const sha512 = createHash('sha512')
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > expectedBytes) {
        await reader.cancel()
        return undefined
      }
      sha256.update(value)
      sha512.update(value)
    }
  } finally { reader.releaseLock() }
  if (bytes !== expectedBytes) return undefined
  return { sha256: sha256.digest('hex'), integrity: `sha512-${sha512.digest('base64')}` }
}

export async function verifySdkPublication(directory: string, candidate: string, ciRunId: number, request: typeof fetch = fetch) {
  const evidence = verifySdkEvidence(directory, candidate, ciRunId)
  if (evidence.state !== 'passed') throw new Error('Candidate SDK archives could not be verified')
  const { version, archives } = evidence
  const packages = await Promise.all(Object.entries(archives).map(async ([shortName, expectedHash]) => {
    const name = `@wrongform/${shortName}`
    const versionUrl = `${registry}/@wrongform%2F${shortName}/${version}`
    const archiveUrl = `${registry}/${name}/-/${shortName}-${version}.tgz`
    const expectedBytes = statSync(join(directory, `wrongform-${shortName}-${version}.tgz`)).size
    const signal = AbortSignal.timeout(20_000)
    const options: RequestInit = { credentials: 'omit', redirect: 'error', signal }
    try {
      const metadata = await request(versionUrl, options)
      if (!metadata.ok) return { name, state: metadata.status === 404 ? 'missing' : 'unavailable', status: metadata.status }
      const body: unknown = await metadata.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return undefined
        throw error
      })
      const parsed = packageVersion.safeParse(body)
      if (!parsed.success || parsed.data.name !== name || parsed.data.version !== version || parsed.data.dist.tarball !== archiveUrl) {
        return { name, state: 'mismatch', source: 'metadata' }
      }
      const archive = await request(archiveUrl, options)
      if (!archive.ok) return { name, state: archive.status === 404 ? 'missing' : 'unavailable', status: archive.status }
      const hashes = await archiveHashes(archive, expectedBytes)
      if (hashes?.sha256 !== expectedHash || hashes.integrity !== parsed.data.dist.integrity) {
        return { name, state: 'mismatch', source: 'archive' }
      }
      return { name, state: 'passed', ...hashes }
    } catch { return { name, state: 'unavailable' } }
  }))
  return { candidate, ciRunId, version, registry, passed: packages.every(item => item.state === 'passed'), packages }
}

if (import.meta.main) {
  const [directory, candidate, run, output, ...extra] = process.argv.slice(2)
  if (!directory || !candidate || !run || extra.length) {
    throw new Error('Usage: node tooling/release/sdk-publication.ts ARCHIVES_DIR COMMIT CI_RUN_ID [REPORT_JSON]')
  }
  const report = await verifySdkPublication(directory, candidate, Number(run))
  const json = JSON.stringify(report, null, 2) + '\n'
  if (output) writeFileSync(output, json)
  process.stdout.write(json)
  if (!report.passed) process.exitCode = 1
}
