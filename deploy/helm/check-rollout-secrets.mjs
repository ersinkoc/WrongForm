import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const component = 'app.kubernetes.io/component'
const rendererToken = {
  name: 'renderer-token', secretName: 'wrongform-renderer', mountPath: '/run/wrongform-renderer', files: ['token'],
}
const rendererTrust = {
  name: 'renderer-trust', secretName: 'wrongform-renderer-ca', mountPath: '/run/wrongform-renderer-trust', files: ['ca.crt'],
}
const rendererCertificate = {
  name: 'renderer-certificate', secretName: 'wrongform-renderer-tls', mountPath: '/run/wrongform-renderer-tls', files: ['tls.crt', 'tls.key'],
}
const optionalFeatures = { browserSetup: true, databaseTls: true, metricsSecret: 'wrongform-metrics' }
const tlsEnvironment = {
  api: {},
  worker: { WRONGFORM_PDF_RENDERER_ORIGIN: 'https://renderer:3000',
    WRONGFORM_PDF_RENDERER_CA_FILE: '/run/wrongform-renderer-trust/ca.crt' },
  renderer: { WRONGFORM_RENDERER_TLS_CERT_FILE: '/run/wrongform-renderer-tls/tls.crt',
    WRONGFORM_RENDERER_TLS_KEY_FILE: '/run/wrongform-renderer-tls/tls.key' },
}
const tlsEnvironmentNames = Object.values(tlsEnvironment).flatMap(Object.keys)

function matchesTlsEnvironment(container, role) {
  const expected = tlsEnvironment[role]
  const actual = (container.env ?? []).filter(entry => tlsEnvironmentNames.includes(entry.name))
  return actual.length === Object.keys(expected).length &&
    Object.entries(expected).every(([name, value]) => actual.some(entry => entry.name === name && entry.value === value))
}

function matchesArgument(container, flag, value) {
  const args = container.args ?? []
  const index = args.indexOf(flag)
  return value === undefined ? index === -1 : index >= 0 && args.lastIndexOf(flag) === index && args[index + 1] === value
}

function matchesOptionalFeatures(container, setup, metrics, databaseTls) {
  const flags = (container.env ?? []).filter(entry => entry.name === 'WRONGFORM_DATABASE_TLS_REQUIRED')
  return matchesArgument(container, '--setup-key-file', setup ? '/var/lib/wrongform/setup-key' : undefined) &&
    matchesArgument(container, '--metrics-token-file', metrics ? '/run/wrongform-metrics/token' : undefined) &&
    (databaseTls ? flags.length === 1 && flags[0].value === 'true' : flags.length === 0)
}

function matchesProjection(spec, container, expected) {
  const secret = spec.volumes.find(volume => volume.name === expected.name)?.secret
  const mounts = (container.volumeMounts ?? []).filter(mount =>
    mount.name === expected.name || mount.mountPath === expected.mountPath)
  const [mount] = mounts
  return secret?.secretName === expected.secretName && secret.defaultMode === 0o440 && secret.optional !== true &&
    isDeepStrictEqual(secret.items?.map(({ key, path, mode }) => ({ key, path, mode })).sort((a, b) => a.key.localeCompare(b.key)),
      expected.files.map(key => ({ key, path: key, mode: undefined }))) &&
    mounts.length === 1 && mount.name === expected.name && mount.mountPath === expected.mountPath &&
    mount.readOnly === true && !mount.subPath && !mount.subPathExpr
}

export function verifyRolloutSecrets(pods, installationSecret, rendererEnabled, rendererTls = false,
  { browserSetup = false, databaseTls = false, metricsSecret } = {}) {
  if (rendererTls && !rendererEnabled) throw new Error('Renderer TLS requires the renderer workload')
  const roles = ['api', 'api', ...(rendererEnabled ? ['renderer'] : []), 'worker']
  if (!Array.isArray(pods?.items) || !isDeepStrictEqual(pods.items.map(pod => pod.metadata.labels?.[component]).sort(), roles)) {
    throw new Error('Unexpected rollout workloads for Secret verification')
  }
  for (const { metadata, spec } of pods.items) {
    const role = metadata.labels[component]
    const setup = role === 'api' && browserSetup
    const metrics = role === 'api' && metricsSecret
    const postgresTls = role !== 'renderer' && databaseTls
    const expected = role === 'renderer' ? [rendererToken] : [{
      name: 'installation', secretName: installationSecret, mountPath: '/var/lib/wrongform',
      files: ['config.json', 'installation-url', ...(postgresTls ? ['postgres-ca.crt'] : []), ...(setup ? ['setup-key'] : [])],
    }]
    if (metrics) expected.push({
      name: 'metrics-token', secretName: metrics, mountPath: '/run/wrongform-metrics', files: ['token'],
    })
    if (role === 'worker' && rendererEnabled) expected.push(rendererToken)
    if (rendererTls && role !== 'api') expected.push(rendererTrust)
    if (rendererTls && role === 'renderer') expected.push(rendererCertificate)
    const [container] = spec.containers
    if (spec.automountServiceAccountToken !== false || spec.containers.length !== 1 || container.name !== role ||
        spec.initContainers?.length || spec.ephemeralContainers?.length ||
        spec.volumes.filter(volume => volume.secret).length !== expected.length ||
        spec.volumes.some(volume => volume.projected?.sources?.some(source => source.secret || source.serviceAccountToken)) ||
        container.env?.some(entry => entry.valueFrom?.secretKeyRef) ||
        container.envFrom?.some(entry => entry.secretRef) ||
        !matchesOptionalFeatures(container, setup, metrics, postgresTls) ||
        (rendererTls && !matchesTlsEnvironment(container, role)) ||
        !expected.every(projection => matchesProjection(spec, container, projection))) {
      throw new Error(`Unexpected ${role === 'api' ? 'API' : role} Secret access in rollout`)
    }
  }
  return pods.items.map(({ metadata }) => ({ name: metadata.name, role: metadata.labels[component] }))
}

if (import.meta.main) {
  const [, , installationSecret, renderer, tls = 'false', mode = 'default'] = process.argv
  if (!installationSecret || !['true', 'false'].includes(renderer) || !['true', 'false'].includes(tls) ||
      !['default', 'optional'].includes(mode)) {
    throw new Error('Usage: node check-rollout-secrets.mjs INSTALLATION_SECRET RENDERER_ENABLED [RENDERER_TLS] [default|optional]')
  }
  const checked = verifyRolloutSecrets(JSON.parse(readFileSync(0, 'utf8')), installationSecret, renderer === 'true', tls === 'true',
    mode === 'optional' ? optionalFeatures : undefined)
  process.stderr.write(`Verified read-only Secret files on ${checked.length} rollout pods.\n`)
  process.stdout.write(JSON.stringify(checked) + '\n')
}
