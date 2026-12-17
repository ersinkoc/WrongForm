import { v } from '@oxog/vld'
import { registryPackageName, registryVersion } from '../src/catalog.ts'
import type { RegistryCatalog, RegistryEntry } from '../src/catalog.ts'
import { auditNpmProvenance, npmRegistry } from './npm-provenance.ts'
import type { AttestedRelease } from './npm-provenance.ts'
import type { CommunityCheck } from './community-check.ts'
import { inspectRegistryManifest } from './registry-manifest.ts'

const keyword = 'wrongform-plugin'
const pageSize = 100
const maxPages = 10
const archiveLimit = 8 * 1024 * 1024
const metadataLimit = 1024 * 1024
const nameVersion = { name: registryPackageName, version: registryVersion }
const candidateSchema = v.object({ ...nameVersion, description: v.string().max(4_096).exactOptional() })
const searchPage = v.object({ total: v.number().int().min(0), objects: v.array(v.object({ package: v.unknown() })).max(pageSize) })
const releaseSchema = candidateSchema.extend({
  keywords: v.array(v.string()).exactOptional(),
  dist: v.object({
    tarball: v.string(), integrity: v.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/u),
    attestations: v.object({ url: v.string() }).exactOptional(),
  }),
})
type Candidate = v.infer<typeof candidateSchema>

interface DiscoveryOptions {
  readonly request?: typeof fetch
  readonly audit?: typeof auditNpmProvenance
  readonly signal?: AbortSignal
  readonly checkCommunity?: CommunityCheck
}

async function download(request: typeof fetch, url: URL, maxBytes: number, signal: AbortSignal) {
  const registry = new URL(npmRegistry)
  if (url.origin !== registry.origin || url.username || url.password) throw new Error('Unexpected npm registry origin')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
  if (!response.ok || !response.body) throw new Error('npm registry request failed')

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return Buffer.concat(chunks, length)
      length += chunk.value.length
      if (length > maxBytes) throw new Error('npm registry response exceeds its size limit')
      chunks.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

async function search(request: typeof fetch, signal: AbortSignal) {
  const entries = new Map<string, Candidate>()
  let partial = false
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const from = pageIndex * pageSize
    const url = new URL('-/v1/search', npmRegistry)
    url.search = new URLSearchParams({ text: 'keywords:' + keyword, size: String(pageSize), from: String(from) }).toString()
    try {
      const page = searchPage.parse(JSON.parse((await download(request, url, metadataLimit, signal)).toString('utf8')))
      for (const result of page.objects) {
        const candidate = candidateSchema.safeParse(result.package)
        if (!candidate.success) partial = true
        else if (!entries.has(candidate.data.name)) entries.set(candidate.data.name, candidate.data)
      }
      if (from + page.objects.length >= page.total) return { entries: [...entries.values()], partial }
      if (page.objects.length < pageSize) return { entries: [...entries.values()], partial: true }
    } catch (error) {
      if (pageIndex === 0) throw error
      break
    }
  }
  return { entries: [...entries.values()], partial: true }
}

async function inspect(candidate: Candidate, request: typeof fetch, signal: AbortSignal, checkCommunity?: CommunityCheck) {
  const { name, version } = candidate
  const base: RegistryEntry = { name, version, description: candidate.description ?? '', provenance: 'unverified', conformance: 'untested' }
  let claim: AttestedRelease | undefined
  try {
    const url = new URL(encodeURIComponent(name) + '/' + encodeURIComponent(version), npmRegistry)
    const release = releaseSchema.parse(JSON.parse((await download(request, url, metadataLimit, signal)).toString('utf8')))
    if (release.name !== name || release.version !== version) throw new Error('npm returned a different package version')
    if (!release.keywords?.includes(keyword)) return undefined
    const digest = Buffer.from(release.dist.integrity.slice('sha512-'.length), 'base64').toString('hex')
    const entry: RegistryEntry = { ...base, description: release.description ?? base.description,
      provenance: release.dist.attestations ? 'unverified' : 'absent' }
    if (release.dist.attestations) claim = { name, version, digest }
    try {
      const archive = await download(request, new URL(release.dist.tarball), archiveLimit, signal)
      const manifest = await inspectRegistryManifest(archive, digest, version)
      const conformance = await checkCommunity?.({ archive, digest, version }).catch(() => 'untested' as const) ?? 'untested'
      return { entry: { ...entry, manifest, conformance }, claim, failed: false }
    } catch {
      return { entry, claim, failed: true }
    }
  } catch {
    return { entry: base, claim, failed: true }
  }
}

export async function discoverNpmPlugins({ request = fetch, audit = auditNpmProvenance,
  signal = AbortSignal.timeout(90_000), checkCommunity }: DiscoveryOptions = {}): Promise<RegistryCatalog> {
  try {
    const { entries, partial } = await search(request, signal)
    const items: RegistryEntry[] = []
    const claims: AttestedRelease[] = []
    let incomplete = partial
    const concurrentRequests = 4
    for (let index = 0; index < entries.length; index += concurrentRequests) {
      if (signal.aborted) { incomplete = true; break }
      const inspected = await Promise.all(entries.slice(index, index + concurrentRequests).map(entry => inspect(entry, request, signal, checkCommunity)))
      for (const result of inspected) {
        if (!result) continue
        items.push(result.entry)
        if (result.claim) claims.push(result.claim)
        incomplete ||= result.failed
      }
    }
    const verified = await audit(claims).catch(() => new Set<string>())
    return {
      state: incomplete ? 'partial' : 'checked',
      items: items.map<RegistryEntry>(item => verified.has(`${item.name}@${item.version}`) ? { ...item, provenance: 'verified' } : item)
        .sort((left, right) => left.name.localeCompare(right.name, 'en')),
    }
  } catch {
    return { state: 'unavailable', items: [] }
  }
}
