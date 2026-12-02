import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIdentitySessions, newId } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'

const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' } as const
const locales = { id: 'locale-en', package: '@wrongform/plugin-locale-en', version: '0.2.0', trust: 'core' } as const
const provider = { id: 'collab-ai-fixture', package: '@wrongform/plugin-collab-ai-fixture', version: '1.0.0', trust: 'core' } as const
const model = 'scripted'
const plugins = [fields, locales, provider]

const syntheticProvider = String.raw`
import { v } from '@oxog/vld'
export const configSchema = v.strictObject({})
export default function setup(ctx) {
  ctx.aiProviders.register({
    name: 'chat',
    configSchema,
    async listModels() {
      return [{ id: 'scripted', name: 'Scripted', tools: true, local: true }]
    },
    async *chat(_config, request) {
      const instruction = request.messages.at(-1)?.content
      const targets = typeof instruction === 'string' ? instruction.match(/nd_[0-9A-HJKMNP-TV-Z]{26}/g) : undefined
      if (request.feature !== 'builder.edit' || targets?.length !== 2) throw new Error('Expected two synthetic field IDs')
      const labels = ['Reviewed contact', 'Reviewed obsolete']
      yield { type: 'toolCall', id: 'collab-proposal', name: 'propose_changes', inputDelta: JSON.stringify({
        summary: 'Clarify the contact and obsolete fields',
        ops: targets.map((nodeId, index) => ({ kind: 'node.set', nodeId, path: ['label', 'en'], value: labels[index] })),
      }) }
      yield { type: 'usage', inputTokens: 10, outputTokens: 8 }
      yield { type: 'done' }
    },
  })
}
`

async function fixturePort() {
  const listener = createServer().listen(0, '127.0.0.1')
  try {
    await once(listener, 'listening')
    const address = listener.address()
    if (!address || typeof address === 'string') throw new Error('Expected an available local TCP port')
    return address.port
  } finally { await listener[Symbol.asyncDispose]() }
}

async function preparePlugins(directory: string) {
  const modules = join(directory, 'node_modules')
  const root = join(modules, provider.package)
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  await mkdir(join(modules, '@oxog'), { recursive: true })
  const lock = Object.fromEntries(plugins.map(({ id, ...plugin }) => [id, { ...plugin, permissions: [] }]))
  const integrity = 'sha256-' + createHash('sha256').update(syntheticProvider).digest('base64')
  await Promise.all([
    writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock })),
    writeFile(join(root, 'package.json'), JSON.stringify({ name: provider.package, version: provider.version, type: 'module', exports: './dist/server.js' })),
    writeFile(join(dist, 'plugin.json'), JSON.stringify({
      id: provider.id, version: provider.version, trust: provider.trust, engine: '*', author: 'WrongForm', license: 'MIT',
      displayName: { en: 'Scripted test provider' }, description: { en: 'Deterministic collaboration proposals' },
      contributes: ['aiProviders'], permissions: [], configScope: 'tenant', config: { type: 'object' },
      entries: { server: './server.js' }, integrity: { server: integrity },
    })),
    writeFile(join(dist, 'server.js'), syntheticProvider),
    symlink(fileURLToPath(new URL('../node_modules/@oxog/vld', import.meta.url)), join(modules, '@oxog/vld'), 'junction'),
    ...[fields, locales].map(plugin => symlink(fileURLToPath(new URL(`../../../plugins/${plugin.id}/`, import.meta.url)),
      join(modules, plugin.package), 'junction')),
  ])
}

async function issueSecondEditor(pool: DatabasePool, database: DatabasePools, masterKey: Buffer, tenantId: string, roleId: string) {
  const userId = newId('usr')
  await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1, 'other-editor@example.test', 'Other editor')", [userId])
  await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')",
    [newId('mem'), tenantId, userId, roleId])
  const sessions = createIdentitySessions(database, { masterKey })
  const session = await sessions.issue(userId, { mfaSatisfied: false })
  await sessions.switchTenant(session, tenantId)
  return sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
}

export async function collabFixture(directory: string, pool: DatabasePool, url: string) {
  await preparePlugins(directory)
  const masterKey = Buffer.alloc(32, 113)
  const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
  const otherCookie = await issueSecondEditor(pool, database, masterKey, tenantId, roleId)
  await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
    [tenantId, roleId, ['forms:read', 'forms:edit', 'forms:publish', 'ai:use']])
  await pool.query('UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1',
    [tenantId, { ai: { provider: provider.id + '/chat', model } }])
  const port = await fixturePort()
  const origin = `http://127.0.0.1:${port}`
  const queue = new PostgresJobQueue(url, () => {})
  const server = await startConfiguredServer({
    directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), realtime: postgresRealtimeSubscriber(url),
    closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
    corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
    config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: masterKey.toString('base64'), plugins },
    http: { hostname: '127.0.0.1', port,
      adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
      browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
    },
  })
  try {
    await pool.query(`
      INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
      SELECT $1, id, true FROM unnest($2::text[]) AS plugin(id)
    `, [tenantId, plugins.map(plugin => plugin.id)])
  } catch (error) {
    await server.stop()
    throw error
  }
  return { origin, formId, tenantId, cookie, csrfToken, otherCookie, stop: server.stop }
}
