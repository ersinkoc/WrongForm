import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from './pools.js'
import { copyArchiveState } from './tenant-move-archives.js'

test('copies archive dependencies before documents and scopes revoked document restoration', async () => {
  const tenant = 'tnt_00000000000000000000000000'
  const layout = [{ name: 'id', type: 'text', generated: '', identity: '' }]
  const source = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => sql.includes('pg_attribute') ? layout : [])
  const target = vi.fn<SqlExecutor['query']>().mockImplementation(async sql => {
    if (sql.includes('pg_attribute')) return layout
    if (sql.includes('AS matches')) return [{ matches: true }]
    if (sql.includes('AS foreign')) return [{ foreign: false }]
    if (sql.includes('count(*)')) return [{ count: '0' }]
    return []
  })
  const counts = { document_templates: 0, document_template_versions: 0, document_bulk_jobs: 0, document_render_jobs: 0,
    documents: 0, export_schedules: 0, exports: 0, gdpr_requests: 0, gdpr_erase_targets: 0 }
  await expect(copyArchiveState({ query: source }, { query: target }, tenant)).resolves.toEqual(counts)
  const cursors = source.mock.calls.filter(([sql]) => sql.startsWith('DECLARE '))
  expect(cursors.map(([sql]) => sql.match(/FROM core\.([a-z_]+)/u)?.[1])).toEqual(Object.keys(counts))
  expect(cursors.map(([, params]) => params)).toEqual(Object.keys(counts).map(() => [tenant]))
  expect(target.mock.calls.map(([sql]) => sql).filter(sql => /^(?:LOCK TABLE|SET LOCAL|SET CONSTRAINTS)/u.test(sql))).toEqual([
    'LOCK TABLE core.plans, core.tenants IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.document_templates IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.document_template_versions IN SHARE ROW EXCLUSIVE MODE',
    'SET CONSTRAINTS core.document_templates_current_version_fkey IMMEDIATE',
    'LOCK TABLE core.document_bulk_jobs IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.document_render_jobs IN SHARE ROW EXCLUSIVE MODE',
    "SET LOCAL app.tenant_move_archives = 'on'",
    'LOCK TABLE core.documents IN SHARE ROW EXCLUSIVE MODE',
    'SET LOCAL app.tenant_move_archives = DEFAULT',
    'LOCK TABLE core.export_schedules IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.exports IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.gdpr_requests IN SHARE ROW EXCLUSIVE MODE',
    'LOCK TABLE core.gdpr_erase_targets IN SHARE ROW EXCLUSIVE MODE',
  ])
})
