import { appendAudit, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records audit identities transactionally without changing the audit chain or deduplication', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations'])
    const tenantId = newId('tnt')
    const sourceEventId = newId('evt')
    const occurredAt = '2024-01-02T03:04:05.000Z'
    const record = {
      tenantId, sourceEventId, occurredAt, actor: { type: 'system', id: null }, subject: { type: 'tenant', id: tenantId },
      action: 'fixture.audit', data: {},
    }
    await database.withTenant(tenantId, tx => appendAudit(tx, record))
    await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: '2025-01-01T00:00:00Z' }))
    await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null, sourceEventId: newId('evt') }))
    await expect(database.withTenant(tenantId, async tx => {
      await appendAudit(tx, { ...record, sourceEventId: newId('evt') })
      throw new Error('Cancel the audit transaction')
    })).rejects.toThrow('Cancel the audit transaction')
    expect(await pool.query(`
      SELECT a.tenant_id AS "tenantId", a.seq::int, a.occurred_at AS "occurredAt",
        k.id = a.id AS matched, c.hash IS NOT NULL AS chained
      FROM core.audit_log a
      LEFT JOIN core.audit_log_event_keys k ON k.id = a.id AND k.tenant_id IS NOT DISTINCT FROM a.tenant_id
        AND k.occurred_at = a.occurred_at AND k.seq = a.seq AND k.source_event_id = a.source_event_id
      LEFT JOIN core.audit_chain c ON c.tenant_key = COALESCE(a.tenant_id, '') AND c.seq = a.seq
      WHERE a.action = 'fixture.audit' ORDER BY a.tenant_id NULLS FIRST
    `)).toEqual([
      { tenantId: null, seq: 1, occurredAt: new Date(occurredAt), matched: true, chained: true },
      { tenantId, seq: 1, occurredAt: new Date(occurredAt), matched: true, chained: true },
    ])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.audit_log_event_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at) VALUES ('direct', $1, 2, now())
    `, [tenantId]))).rejects.toMatchObject({ code: '42501' })
    await expect(pool.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at) VALUES ('platform-duplicate', null, 1, now())
    `)).rejects.toMatchObject({ code: '23505', constraint_name: 'audit_log_event_keys_tenant_id_seq_key' })
    await expect(pool.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at, source_event_id)
      VALUES ('source-duplicate', null, 2, now(), $1)
    `, [sourceEventId])).rejects.toMatchObject({ code: '23505', constraint_name: 'audit_log_event_keys_source_event_id_key' })
    expect(await pool.query('SELECT count(*)::int AS count FROM core.audit_log_event_keys')).toEqual([{ count: 2 }])
    expect(await pool.query('SELECT core.audit_chain_first_problem($1) AS problem', [tenantId])).toEqual([{ problem: null }])
  })
})
