import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyRecipientState } from './tenant-move-recipients.js'

test('projects only organization user IDs and restores dependent records in order', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS matches')) return [{ matches: true }]
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const counts = { tenant_user_references: 0, ai_threads: 0, notifications: 0, workflow_email_digests: 0, workflow_email_digest_items: 0 }
  await expect(copyRecipientState({ query: source }, { query: target }, tenant)).resolves.toEqual(counts)
  const cursors = source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1])).toEqual(Object.keys(counts))
  expect(cursors.map(([, params]) => params)).toEqual(Object.keys(counts).map(() => [tenant]))
  expect(cursors[0]?.[0]).toContain('ROW(ref.tenant_id, ref.user_id, NULL::text)')
  expect(target.mock.calls.map(([sql]) => sql).filter(sql => /^(?:LOCK TABLE|SET LOCAL)/u.test(sql))).toEqual([
    'LOCK TABLE core.plans, core.tenants IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.tenant_user_references IN SHARE ROW EXCLUSIVE MODE',
    "SET LOCAL app.tenant_move_recipients = 'on'",
    'LOCK TABLE core.ai_threads IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.notifications IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.workflow_email_digests IN SHARE ROW EXCLUSIVE MODE',
    'SET LOCAL app.tenant_move_recipients = DEFAULT',
    'LOCK TABLE core.workflow_email_digest_items IN SHARE ROW EXCLUSIVE MODE',
  ])
})
