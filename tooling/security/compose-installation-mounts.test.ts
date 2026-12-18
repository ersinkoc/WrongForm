import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('../../deploy/check-compose-installation-mounts.mjs', import.meta.url))
const installation = '/var/lib/wrongform'
const postgresSecrets = '/var/lib/wrongform-postgres'

function mount(Name: string, Destination: string, RW: boolean) {
  return { Type: 'volume', Name, Destination, RW }
}

function fixture() {
  return {
    credentials: [mount('installation', installation, true), mount('postgres-secrets', postgresSecrets, true)],
    bootstrap: [mount('installation', installation, true), mount('postgres-secrets', postgresSecrets, false)],
    postgres: [mount('postgres-secrets', postgresSecrets, false)],
    app: [mount('installation', installation, false)],
    renderer: [mount('temporary', '/tmp', true)],
  }
}

function run(inventory: ReturnType<typeof fixture>) {
  const input = Object.entries(inventory).map(([service, mounts]) => service + ' ' + JSON.stringify(mounts)).join('\n')
  return spawnSync(process.execPath, [script], { input, encoding: 'utf8' })
}

test('accepts private Compose volumes mounted only by their expected consumers', () => {
  const result = run(fixture())
  expect(result.status).toBe(0)
  expect(result.stdout + result.stderr).toBe('')
})

test('rejects a writable application mount, a substitute volume, an extra reader and a missing reader', () => {
  const mounts = fixture()
  for (const inventory of [
    { ...mounts, app: [mount('installation', installation, true)] },
    { ...mounts, app: [mount('other-installation', installation, false)] },
    { ...mounts, renderer: [mount('postgres-secrets', '/other/path', false)] },
    { ...mounts, postgres: [] },
  ]) {
    const result = run(inventory)
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/(?:Unexpected private Compose volume mount|Missing private Compose volume consumer)/u)
  }
})
