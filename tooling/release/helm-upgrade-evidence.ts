import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { v } from '@oxog/vld'

const digest = v.string().regex(/^sha256:[0-9a-f]{64}$/u)
const reference = v.string().regex(/^[^\s@]+@sha256:[0-9a-f]{64}$/u)
const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const rendererTls = v.literal(true).exactOptional()
const optionalSecretEvidence = v.strictObject({
  method: v.literal('server-dry-run'),
  features: v.strictObject({ browserSetup: v.literal(true), privateMetrics: v.literal(true), databaseTls: v.literal(true), rendererTls: v.literal(true) }),
  workloads: v.strictObject({ api: v.literal(2), worker: v.literal(1), renderer: v.literal(1) }),
}).exactOptional()
const expectedImages = v.strictObject({ previous: reference, candidate: reference, commit, renderer: reference.exactOptional(), rendererTls })
const verifiedImages = v.object({ state: v.literal('passed'), previous: reference, candidate: reference, revision: commit,
  documents: v.object({ renderer: reference, rendererTls }).exactOptional(), optionalSecretProjections: optionalSecretEvidence })
const baselineTag = v.string().regex(/^v?0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/u)
const baselineRelease = v.object({
  requestedTag: baselineTag, tag_name: baselineTag, draft: v.literal(false),
  published_at: v.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u),
  assets: v.array(v.object({ name: v.string(), state: v.string(), size: v.number(), digest: v.unknown() })),
})
const identifier = v.string().regex(/^\S+$/u)
const count = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const image = v.strictObject({
  image: identifier, id: digest, repoDigests: v.array(reference), revision: v.string().nullable(),
  loadedAs: identifier.exactOptional(), runtimeId: identifier.exactOptional(), configurationDigest: digest.exactOptional(),
})
const pod = v.strictObject({ name: identifier, role: v.enum(['api', 'worker']), imageId: identifier })
const secretPod = v.strictObject({ name: identifier, role: v.enum(['api', 'worker', 'renderer']) })
const secretProjections = v.strictObject({ previous: v.array(secretPod).length(3), candidate: v.array(secretPod).min(3).max(4) })
const sample = v.strictObject({ path: v.enum(['/readyz', '/admin/login']), attempts: count,
  attemptsDuringUpgrade: count, errors: count, firstError: v.string().nullable() })
const evidence = v.strictObject({
  platform: v.string().regex(/^linux\/[a-z\d]+$/u).exactOptional(), previous: image, candidate: image,
  previousPods: v.array(pod).length(3), candidatePods: v.array(pod).length(3), samples: v.array(sample).length(2),
  coreMigrations: v.strictObject({ before: count.min(1), after: count.min(1),
    added: v.array(v.string().regex(/^\d{4}_[a-z\d_]+\.sql$/u)) }),
  data: v.strictObject({ publicationRetained: v.boolean(), originalResponseRetained: v.boolean(),
    responseAcceptedAfterUpgrade: v.boolean(), responseNumbers: v.array(count),
    managementSessionRetained: v.boolean().exactOptional(), passwordLoginAfterUpgrade: v.boolean().exactOptional() }),
  documents: v.strictObject({ anonymousDenied: v.boolean(), draftPreview: v.boolean(), queuedPdf: v.boolean(), renderer: image,
    rendererPod: identifier.exactOptional(), rendererTls, rendererSeccompProfile: identifier.exactOptional() }).exactOptional(),
  secretProjections: secretProjections.exactOptional(),
  optionalSecretProjections: optionalSecretEvidence,
})

export interface HelmBaselineEvidence {
  readonly release?: unknown
  readonly image?: Buffer | null | undefined
}

export function inspectHelmBaseline(input: HelmBaselineEvidence | undefined, previous: string) {
  if (input?.release === undefined || input.image === undefined) return { state: 'missing' as const }
  const parsed = baselineRelease.safeParse(input.release)
  const invalid = { state: 'invalid' as const }
  if (!parsed.success || !input.image || input.image.length > 1024) return invalid
  const release = parsed.data
  const tag = release.tag_name
  if (tag !== release.requestedTag) return { state: 'mismatch' as const, tag }
  const assets = release.assets.filter(asset => asset.name === 'wrongform-application-digest.txt')
  const asset = assets[0]
  if (assets.length !== 1 || asset?.state !== 'uploaded' || asset.size !== input.image.length ||
    asset.digest !== 'sha256:' + createHash('sha256').update(input.image).digest('hex')) return invalid
  const pinned = reference.safeParse(input.image.toString('utf8').replace(/\r?\n$/u, ''))
  if (!pinned.success) return invalid
  return pinned.data === previous ? { state: 'passed' as const, tag } : { state: 'mismatch' as const, tag }
}

function matchesRollout(pods: readonly v.infer<typeof pod>[], runtimeId: string | undefined) {
  return pods.filter(pod => pod.role === 'api').length === 2 &&
    (!runtimeId || pods.every(pod => pod.imageId === runtimeId))
}

function matchesSecretPods(checked: readonly v.infer<typeof secretPod>[], rollout: readonly v.infer<typeof secretPod>[]) {
  const expected = new Map(rollout.map(({ name, role }) => [name, role]))
  return checked.length === rollout.length && checked.every(({ name, role }) => expected.get(name) === role && expected.delete(name))
}

export function inspectHelmUpgradeEvidence(input: unknown, expected: v.infer<typeof expectedImages>) {
  const wanted = expectedImages.parse(expected)
  const parsed = evidence.safeParse(input)
  const invalid = { state: 'invalid' as const }
  if (!parsed.success) return invalid
  const { previous, candidate, previousPods, candidatePods, samples, coreMigrations, data, platform, documents,
    secretProjections, optionalSecretProjections } = parsed.data
  if (documents?.rendererTls && !secretProjections) return invalid
  if (new Set([...previousPods, ...candidatePods].map(pod => pod.name)).size !== 6 || new Set(samples.map(sample => sample.path)).size !== 2 ||
    samples.some(sample => sample.attemptsDuringUpgrade > sample.attempts || sample.errors > sample.attempts ||
      (sample.errors === 0) !== (sample.firstError === null)) ||
    new Set(coreMigrations.added).size !== coreMigrations.added.length || coreMigrations.after - coreMigrations.before !== coreMigrations.added.length ||
    !matchesRollout(previousPods, previous.runtimeId) || !matchesRollout(candidatePods, candidate.runtimeId)) return invalid
  if (secretProjections) {
    const rendererPod = documents?.rendererPod
    if (documents && (!rendererPod || [...previousPods, ...candidatePods].some(pod => pod.name === rendererPod))) return invalid
    const candidateRollout = rendererPod ? [...candidatePods, { name: rendererPod, role: 'renderer' as const }] : candidatePods
    if (!matchesSecretPods(secretProjections.previous, previousPods) || !matchesSecretPods(secretProjections.candidate, candidateRollout)) return invalid
  }

  const measurement = { previous: previous.image, candidate: candidate.image, revision: candidate.revision,
    configurationDigest: candidate.configurationDigest, platform, coreMigrations, data,
    ...(secretProjections && { secretProjections }),
    ...(optionalSecretProjections && { optionalSecretProjections }),
    ...(documents && { documents: { renderer: documents.renderer.image, configurationDigest: documents.renderer.configurationDigest,
      anonymousDenied: documents.anonymousDenied, draftPreview: documents.draftPreview, queuedPdf: documents.queuedPdf,
      ...(documents.rendererTls && { rendererTls: documents.rendererTls }),
      ...(documents.rendererSeccompProfile && { rendererSeccompProfile: documents.rendererSeccompProfile }) } }),
    samples: samples.map(({ path, attempts, attemptsDuringUpgrade, errors }) => ({ path, attempts, attemptsDuringUpgrade, errors })) }
  if (samples.some(sample => sample.attemptsDuringUpgrade < 10 || sample.errors !== 0) ||
    !data.publicationRetained || !data.originalResponseRetained || !data.responseAcceptedAfterUpgrade ||
    data.managementSessionRetained === false || data.passwordLoginAfterUpgrade === false ||
    data.responseNumbers.length !== 2 || data.responseNumbers[0] !== 1 || data.responseNumbers[1] !== 2) return { ...measurement, state: 'failed' as const }
  if (previous.image !== wanted.previous || candidate.image !== wanted.candidate || candidate.revision !== wanted.commit ||
    !previous.repoDigests.includes(wanted.previous) || !candidate.repoDigests.includes(wanted.candidate)) return { ...measurement, state: 'mismatch' as const }
  if (!platform || !previous.runtimeId || !candidate.runtimeId) return { ...measurement, state: 'unbound' as const }
  if (previous.id === candidate.id || previous.runtimeId === candidate.runtimeId ||
    wanted.previous.split('@')[1] === wanted.candidate.split('@')[1]) return invalid
  if (wanted.renderer && !documents) return { ...measurement, state: 'missing' as const }
  if (wanted.rendererTls && !documents?.rendererTls) return { ...measurement, state: 'missing' as const }
  if (documents?.rendererTls && !wanted.rendererTls) return { ...measurement, state: 'mismatch' as const }
  if (documents) {
    const { renderer } = documents
    if (!documents.anonymousDenied || !documents.draftPreview || !documents.queuedPdf) return { ...measurement, state: 'failed' as const }
    if (!wanted.renderer || !renderer.runtimeId || !renderer.configurationDigest) return { ...measurement, state: 'unbound' as const }
    if (renderer.image !== wanted.renderer || !renderer.repoDigests.includes(wanted.renderer) ||
        renderer.revision !== wanted.commit) return { ...measurement, state: 'mismatch' as const }
  }
  return { ...measurement, state: 'passed' as const }
}

export function recheckHelmUpgradeEvidence(input: unknown, verification: unknown, expectedCommit: string) {
  const selected = verifiedImages.safeParse(verification)
  if (!selected.success) return { state: 'invalid' as const }
  const { previous, candidate, revision, documents } = selected.data
  if (revision !== expectedCommit) return { state: 'mismatch' as const }
  const report = inspectHelmUpgradeEvidence(input, { previous, candidate, commit: expectedCommit,
    ...(documents && { renderer: documents.renderer, ...(documents.rendererTls && { rendererTls: documents.rendererTls }) }) })
  if (report.state === 'passed' &&
    (report.optionalSecretProjections === undefined) !== (selected.data.optionalSecretProjections === undefined)) {
    return { ...report, state: 'mismatch' as const }
  }
  return report
}

if (import.meta.main) {
  const [file, previous, candidate, revision, renderer, ...extra] = process.argv.slice(2)
  const tls = process.env.WRONGFORM_HELM_RENDERER_TLS || 'false'
  if (!file || !previous || !candidate || !revision || extra.length) {
    throw new Error('Usage: node tooling/release/helm-upgrade-evidence.ts REPORT_JSON PREVIOUS_DIGEST CANDIDATE_DIGEST CANDIDATE_COMMIT [RENDERER_DIGEST]')
  }
  if (!['true', 'false'].includes(tls) || (tls === 'true' && !renderer)) {
    throw new Error('WRONGFORM_HELM_RENDERER_TLS must be false, or true with a renderer digest')
  }
  const result = inspectHelmUpgradeEvidence(JSON.parse(readFileSync(file, 'utf8')), {
    previous, candidate, commit: revision, ...(renderer && { renderer }), ...(tls === 'true' && { rendererTls: true }),
  })
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.state !== 'passed') process.exitCode = 1
}
