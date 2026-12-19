import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const component = 'app.kubernetes.io/component'
const rendererToken = {
  name: 'renderer-token', secretName: 'wrongform-renderer', mountPath: '/run/wrongform-renderer', files: ['token'],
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

export function verifyRolloutSecrets(pods, installationSecret, rendererEnabled) {
  const roles = ['api', 'api', ...(rendererEnabled ? ['renderer'] : []), 'worker']
  if (!Array.isArray(pods?.items) || !isDeepStrictEqual(pods.items.map(pod => pod.metadata.labels?.[component]).sort(), roles)) {
    throw new Error('Unexpected rollout workloads for Secret verification')
  }
  const installation = {
    name: 'installation', secretName: installationSecret, mountPath: '/var/lib/wrongform', files: ['config.json', 'installation-url'],
  }
  for (const { metadata, spec } of pods.items) {
    const role = metadata.labels[component]
    const expected = role === 'renderer' ? [rendererToken] : [installation]
    if (role === 'worker' && rendererEnabled) expected.push(rendererToken)
    const [container] = spec.containers
    if (spec.automountServiceAccountToken !== false || spec.containers.length !== 1 || container.name !== role ||
        spec.initContainers?.length || spec.ephemeralContainers?.length ||
        spec.volumes.filter(volume => volume.secret).length !== expected.length ||
        spec.volumes.some(volume => volume.projected?.sources?.some(source => source.secret || source.serviceAccountToken)) ||
        container.env?.some(entry => entry.valueFrom?.secretKeyRef) ||
        container.envFrom?.some(entry => entry.secretRef) ||
        !expected.every(projection => matchesProjection(spec, container, projection))) {
      throw new Error(`Unexpected ${role === 'api' ? 'API' : role} Secret access in rollout`)
    }
  }
  return pods.items.map(({ metadata }) => ({ name: metadata.name, role: metadata.labels[component] }))
}

if (import.meta.main) {
  const [, , installationSecret, renderer] = process.argv
  if (!installationSecret || !['true', 'false'].includes(renderer)) {
    throw new Error('Usage: node check-rollout-secrets.mjs INSTALLATION_SECRET RENDERER_ENABLED')
  }
  const checked = verifyRolloutSecrets(JSON.parse(readFileSync(0, 'utf8')), installationSecret, renderer === 'true')
  process.stderr.write(`Verified read-only Secret files on ${checked.length} rollout pods.\n`)
  process.stdout.write(JSON.stringify(checked) + '\n')
}
