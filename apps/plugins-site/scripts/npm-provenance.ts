import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { registryPackageName, registryVersion } from '../src/catalog.ts'

export const npmRegistry = 'https://registry.npmjs.org/'
const run = promisify(execFile)
const identity = { name: registryPackageName, version: registryVersion }
const auditEntry = v.object(identity)
const envelope = v.object({
  bundle: v.object({ dsseEnvelope: v.object({ payload: v.string().max(512_000) }) }),
})
const auditReport = v.object({
  invalid: v.array(auditEntry), missing: v.array(auditEntry),
  verified: v.array(v.object({ ...identity, registry: v.literal(npmRegistry), attestationBundles: v.array(envelope) })),
})
const statementSchema = v.object({
  predicateType: v.enum(['https://slsa.dev/provenance/v0.2', 'https://slsa.dev/provenance/v1']),
  subject: v.array(v.object({ digest: v.object({ sha512: v.string().regex(/^[0-9a-f]{128}$/u) }) })).min(1),
})
const release = v.strictObject({ ...identity, digest: v.string().regex(/^[0-9a-f]{128}$/u) })
export type AttestedRelease = v.infer<typeof release>

function releaseKey({ name, version }: Pick<AttestedRelease, 'name' | 'version'>) {
  return `${name}@${version}`
}

function parsedJson(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

export function matchVerifiedProvenance(output: string, releases: readonly AttestedRelease[]): ReadonlySet<string> {
  const report = auditReport.safeParse(parsedJson(output))
  if (!report.success) return new Set()
  const rejected = new Set([...report.data.invalid, ...report.data.missing].map(releaseKey))
  const candidates = new Map(releases.map(item => [releaseKey(item), item.digest]))
  return new Set(report.data.verified.flatMap(verified => {
    const key = releaseKey(verified)
    const digest = candidates.get(key)
    if (!digest || rejected.has(key)) return []
    const matchingBuild = verified.attestationBundles.some(({ bundle }) => {
      const decoded = Buffer.from(bundle.dsseEnvelope.payload, 'base64').toString('utf8')
      const statement = statementSchema.safeParse(parsedJson(decoded))
      return statement.success && statement.data.subject[0]?.digest.sha512 === digest
    })
    return matchingBuild ? [key] : []
  }))
}

export async function auditNpmProvenance(releases: readonly AttestedRelease[]): Promise<ReadonlySet<string>> {
  if (releases.length === 0) return new Set()
  const candidates = v.array(release).parse(releases)
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-npm-provenance-'))
  try {
    const userconfig = join(directory, 'user.npmrc')
    const globalconfig = join(directory, 'global.npmrc')
    await Promise.all([
      writeFile(join(directory, 'package.json'), JSON.stringify({
        name: 'wrongform-provenance-check', version: '0.0.0', private: true,
        dependencies: Object.fromEntries(candidates.map(({ name, version }) => [name, version])),
      })),
      writeFile(userconfig, ''), writeFile(globalconfig, ''),
    ])
    // npm audit signatures inventories installed identities, then verifies their registry attestations.
    // These package.json files give it that inventory without fetching or executing any package code.
    for (const { name, version } of candidates) {
      const node = join(directory, 'node_modules', name)
      await mkdir(node, { recursive: true })
      await writeFile(join(node, 'package.json'), JSON.stringify({ name, version }))
    }
    const result = await run('npm', [
      'audit', 'signatures', '--include-attestations', '--json', '--ignore-scripts', '--no-update-notifier',
      '--fetch-retries=1', '--fetch-timeout=10000', '--registry=' + npmRegistry,
      '--userconfig=' + userconfig, '--globalconfig=' + globalconfig, '--cache=' + join(directory, 'cache'),
    ], { cwd: directory, timeout: 75_000, maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH } }).catch((failure: unknown) => failure)
    if (typeof result !== 'object' || result === null || !('stdout' in result) || typeof result.stdout !== 'string') return new Set()
    return matchVerifiedProvenance(result.stdout, candidates)
  } finally { await rm(directory, { recursive: true, force: true }) }
}
