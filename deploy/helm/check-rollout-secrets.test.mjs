import { expect, test } from 'vitest'
import { verifyRolloutSecrets } from './check-rollout-secrets.mjs'

const installation = 'candidate-installation'

function fixture(rendererEnabled = false) {
  const pods = ['api', 'api', 'worker', ...(rendererEnabled ? ['renderer'] : [])].map((role, index) => {
    const sources = []
    if (role !== 'renderer') sources.push({
      name: 'installation', secretName: installation, mountPath: '/var/lib/wrongform', files: ['config.json', 'installation-url'],
    })
    if (rendererEnabled && role !== 'api') sources.push({
      name: 'renderer-token', secretName: 'wrongform-renderer', mountPath: '/run/wrongform-renderer', files: ['token'],
    })
    return {
      metadata: { name: `${role}-${index}`, labels: { 'app.kubernetes.io/component': role } },
      spec: {
        automountServiceAccountToken: false,
        volumes: [
          { name: 'temporary', emptyDir: {} },
          ...sources.map(({ name, secretName, files }) => ({
            name, secret: { secretName, defaultMode: 0o440, items: files.map(key => ({ key, path: key })) },
          })),
        ],
        containers: [{
          name: role,
          volumeMounts: [
            { name: 'temporary', mountPath: '/tmp' },
            ...sources.map(({ name, mountPath }) => ({ name, mountPath, readOnly: true })),
          ],
        }],
      },
    }
  })
  return { items: pods }
}

test.each([false, true])('checks each expected Pod Secret projection (renderer enabled: %s)', rendererEnabled => {
  const pods = fixture(rendererEnabled)
  expect(verifyRolloutSecrets(pods, installation, rendererEnabled)).toEqual([
    { name: 'api-0', role: 'api' }, { name: 'api-1', role: 'api' }, { name: 'worker-2', role: 'worker' },
    ...(rendererEnabled ? [{ name: 'renderer-3', role: 'renderer' }] : []),
  ])
})

test.each([
  ['wrong Secret', pod => { pod.spec.volumes[1].secret.secretName = 'old-installation' }],
  ['unexpected file', pod => { pod.spec.volumes[1].secret.items.push({ key: 'setup-key', path: 'setup-key' }) }],
  ['renamed file', pod => { pod.spec.volumes[1].secret.items[0].path = 'other-file' }],
  ['per-file permission override', pod => { pod.spec.volumes[1].secret.items[0].mode = 0o660 }],
  ['write permission', pod => { pod.spec.containers[0].volumeMounts[1].readOnly = false }],
  ['additional Secret', pod => { pod.spec.volumes.push({ name: 'extra', secret: { secretName: 'extra' } }) }],
  ['additional projected Secret', pod => { pod.spec.volumes.push({ name: 'extra', projected: { sources: [{ secret: { name: 'extra' } }] } }) }],
  ['implicit service account token', pod => { delete pod.spec.automountServiceAccountToken }],
  ['explicit service account token', pod => { pod.spec.volumes.push({ name: 'extra', projected: { sources: [{ serviceAccountToken: { path: 'token' } }] } }) }],
  ['environment Secret', pod => { pod.spec.containers[0].env = [{ name: 'EXTRA', valueFrom: { secretKeyRef: { name: 'extra', key: 'value' } } }] }],
  ['environment Secret import', pod => { pod.spec.containers[0].envFrom = [{ secretRef: { name: 'extra' } }] }],
])('rejects a Pod with %s', (_description, change) => {
  const pods = fixture()
  change(pods.items[0])
  expect(() => verifyRolloutSecrets(pods, installation, false)).toThrow(/Unexpected API Secret access/u)
})

test('requires the renderer token on the worker and renderer only', () => {
  const pods = fixture(true)
  const [api, , worker, renderer] = pods.items
  const token = worker.spec.volumes.pop()
  api.spec.volumes.push(token)
  expect(() => verifyRolloutSecrets(pods, installation, true)).toThrow(/Unexpected API Secret access/u)
  api.spec.volumes.pop()
  expect(() => verifyRolloutSecrets(pods, installation, true)).toThrow(/Unexpected worker Secret access/u)
  worker.spec.volumes.push(token)
  renderer.spec.volumes.push(worker.spec.volumes[1])
  expect(() => verifyRolloutSecrets(pods, installation, true)).toThrow(/Unexpected renderer Secret access/u)
})

test('requires scoped renderer TLS mounts and the worker HTTPS origin', () => {
  const pods = fixture(true)
  const [api, , worker, renderer] = pods.items
  function project(pod, name, secretName, mountPath, keys) {
    pod.spec.volumes.push({ name, secret: { secretName, defaultMode: 0o440, items: keys.map(key => ({ key, path: key })) } })
    pod.spec.containers[0].volumeMounts.push({ name, mountPath, readOnly: true })
  }
  for (const pod of [worker, renderer]) {
    project(pod, 'renderer-trust', 'wrongform-renderer-ca', '/run/wrongform-renderer-trust', ['ca.crt'])
  }
  project(renderer, 'renderer-certificate', 'wrongform-renderer-tls', '/run/wrongform-renderer-tls', ['tls.crt', 'tls.key'])
  worker.spec.containers[0].env = [
    { name: 'WRONGFORM_PDF_RENDERER_ORIGIN', value: 'https://renderer:3000' },
    { name: 'WRONGFORM_PDF_RENDERER_CA_FILE', value: '/run/wrongform-renderer-trust/ca.crt' },
  ]
  renderer.spec.containers[0].env = [
    { name: 'WRONGFORM_RENDERER_TLS_CERT_FILE', value: '/run/wrongform-renderer-tls/tls.crt' },
    { name: 'WRONGFORM_RENDERER_TLS_KEY_FILE', value: '/run/wrongform-renderer-tls/tls.key' },
  ]
  expect(verifyRolloutSecrets(pods, installation, true, true)).toHaveLength(4)
  const [origin, ca] = worker.spec.containers[0].env
  origin.value = 'http://renderer:3000'
  expect(() => verifyRolloutSecrets(pods, installation, true, true)).toThrow(/Unexpected worker Secret access/u)
  origin.value = 'https://renderer:3000'
  worker.spec.containers[0].env = [origin]
  expect(() => verifyRolloutSecrets(pods, installation, true, true)).toThrow(/Unexpected worker Secret access/u)
  worker.spec.containers[0].env.push(ca)
  api.spec.volumes.push(renderer.spec.volumes.at(-1))
  expect(() => verifyRolloutSecrets(pods, installation, true, true)).toThrow(/Unexpected API Secret access/u)
  api.spec.volumes.pop()
  worker.spec.volumes.push(renderer.spec.volumes.at(-1))
  expect(() => verifyRolloutSecrets(pods, installation, true, true)).toThrow(/Unexpected worker Secret access/u)
})

const optional = { browserSetup: true, databaseTls: true, metricsSecret: 'wrongform-metrics' }

function optionalFixture() {
  const pods = fixture(true)
  for (const pod of pods.items) {
    const [container] = pod.spec.containers
    if (container.name === 'renderer') continue
    pod.spec.volumes[1].secret.items.push({ key: 'postgres-ca.crt', path: 'postgres-ca.crt' })
    container.env = [{ name: 'WRONGFORM_DATABASE_TLS_REQUIRED', value: 'true' }]
    if (container.name === 'api') {
      pod.spec.volumes[1].secret.items.push({ key: 'setup-key', path: 'setup-key' })
      pod.spec.volumes.push({ name: 'metrics-token', secret: {
        secretName: optional.metricsSecret, defaultMode: 0o440, items: [{ key: 'token', path: 'token' }],
      } })
      container.volumeMounts.push({ name: 'metrics-token', mountPath: '/run/wrongform-metrics', readOnly: true })
      container.args = ['--setup-key-file', '/var/lib/wrongform/setup-key', '--metrics-token-file', '/run/wrongform-metrics/token']
    }
  }
  return pods
}

test('allows optional Secret files only on their declared workloads', () => {
  expect(verifyRolloutSecrets(optionalFixture(), installation, true, false, optional)).toHaveLength(4)
})

test.each([
  ['setup key path', 0, 'API', pod => { pod.spec.containers[0].args[1] = '/tmp/setup-key' }],
  ['metrics token path', 0, 'API', pod => { pod.spec.containers[0].args[3] = '/tmp/metrics-token' }],
  ['writable metrics mount', 0, 'API', pod => { pod.spec.containers[0].volumeMounts.at(-1).readOnly = false }],
  ['setup key on worker', 2, 'worker', pod => { pod.spec.volumes[1].secret.items.push({ key: 'setup-key', path: 'setup-key' }) }],
  ['PostgreSQL CA missing on worker', 2, 'worker', pod => { pod.spec.volumes[1].secret.items.pop() }],
  ['PostgreSQL TLS disabled on worker', 2, 'worker', pod => { pod.spec.containers[0].env[0].value = 'false' }],
  ['PostgreSQL CA on renderer', 3, 'renderer', pod => { pod.spec.volumes[1].secret.items.push({ key: 'postgres-ca.crt', path: 'postgres-ca.crt' }) }],
])('rejects optional Secret drift for %s', (_description, index, role, change) => {
  const pods = optionalFixture()
  change(pods.items[index])
  expect(() => verifyRolloutSecrets(pods, installation, true, false, optional)).toThrow(`Unexpected ${role} Secret access`)
})
