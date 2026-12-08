import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyWebhookState } from './tenant-move-webhooks.js'

const tenant = 'tnt_00000000000000000000000000'
const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]

function makeSource() {
  return vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
}

function makeTarget(conflict?: string) {
  return vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS mismatch')) return [{ mismatch: conflict === 'registry' }]
    if (sql.includes('AS foreign')) return [{ foreign: conflict === 'organization' && sql.includes('core.tenants') }]
    if (sql.includes('AS matches')) return [{ matches: !sql.includes(`FROM core.${conflict}`) }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
}

test('prepares the local organization reference and copies webhook deliveries in replay order', async () => {
  const source = makeSource()
  const target = makeTarget()
  await expect(copyWebhookState({ query: source }, { query: target }, tenant))
    .resolves.toEqual({ webhooks: 0, webhook_deliveries: 0, webhook_delivery_attempts: 0 })
  expect(target).toHaveBeenCalledWith(expect.stringContaining("'suspended'"), [tenant, 'wrongform-dedicated-staging', 'Dedicated staging'])
  const cursors = source.mock.calls.filter(([sql]) => sql.includes('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1]))
    .toEqual(['webhooks', 'webhook_deliveries', 'webhook_delivery_attempts'])
  expect(cursors[1]?.[0]).toContain('child.replay_of = tree.id')
  expect(cursors[1]?.[0]).toContain('ORDER BY tree.depth, tree.id')
  expect(cursors.map(([, params]) => params)).toEqual([[tenant], [tenant], [tenant]])
})

test.each([
  ['organization', 'core.tenants'], ['plans', 'core.plans'], ['tenants', 'core.tenants'], ['registry', 'core.webhook_delivery_keys'],
])('rejects a conflicting webhook target at the %s check', async (conflict, table) => {
  const source = makeSource()
  const target = makeTarget(conflict)
  await expect(copyWebhookState({ query: source }, { query: target }, tenant)).rejects.toMatchObject({
    code: 'db.tenant_move_target_data_conflict', message: expect.stringContaining(table),
  })
  if (conflict !== 'registry') expect(source.mock.calls.some(([sql]) => sql.includes('DECLARE '))).toBe(false)
})
