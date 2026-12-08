import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendAudit, newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { withTestDatabase } from './test-database.js'

const migrations = fileURLToPath(new URL('../../kernel/migrations/', import.meta.url))
const chainMigration = '0109_audit_chain.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('anchors existing audit records and chains committed scoped additions', async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-audit-before-chain-'))
    try {
      const earlier = (await readdir(migrations)).filter(file => /^\d{4}_.+\.sql$/u.test(file) && file < chainMigration)
      await Promise.all(earlier.map(file => copyFile(join(migrations, file), join(prior, file))))
      await runCoreMigrations(pool, prior)
    } finally { await rm(prior, { recursive: true, force: true }) }

    const tenantId = newId('tnt')
    const otherId = newId('tnt')
    const eventId = newId('evt')
    const record = {
      tenantId, actor: { type: 'system', id: null }, subject: { type: 'workspace', id: 'fixture' },
      action: 'workspace.updated', data: { name: 'İş akışı', created: 1.5 }, occurredAt: '2026-03-20T15:00:00.123456Z',
    }
    await appendAudit(pool, record)
    await appendAudit(pool, { ...record, tenantId: otherId })
    await appendAudit(pool, { ...record, tenantId: null })
    await runCoreMigrations(pool)

    function tenantSql<T>(id: string, operation: (tx: SqlExecutor) => Promise<T>) {
      return pool.transaction(async tx => {
        await tx.query('SET LOCAL ROLE wrongform_app')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [id])
        return operation(tx)
      })
    }

    await Promise.all([
      ...Array.from({ length: 5 }, () => tenantSql(tenantId, tx => appendAudit(tx, { ...record, sourceEventId: eventId }))),
      ...Array.from({ length: 5 }, () => tenantSql(tenantId, tx => appendAudit(tx, record))),
    ])
    await expect(tenantSql(tenantId, async tx => {
      await appendAudit(tx, record)
      throw new Error('Cancel the audit transaction')
    })).rejects.toThrow('Cancel the audit transaction')

    const count = () => tenantSql(tenantId, tx => tx.query('SELECT count(*)::int AS count FROM core.audit_chain'))
    expect(await count()).toEqual([{ count: 7 }])
    await tenantSql(tenantId, tx => tx.query(`
      WITH allocated AS (
        UPDATE core.audit_seq SET last_seq = last_seq + 2 WHERE tenant_key = $1 RETURNING last_seq
      )
      INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type)
      SELECT id, $1, last_seq - position + 1, clock_timestamp(), '{"type":"system","id":null}', 'batch', 'workspace'
      FROM allocated CROSS JOIN unnest($2::text[]) WITH ORDINALITY AS fixture(id, position)
      ORDER BY position
    `, [tenantId, [newId('aud'), newId('aud')]]))
    expect(await count()).toEqual([{ count: 9 }])
    const check = (scope: string | null) => pool.query('SELECT core.audit_chain_first_problem($1)::text AS seq', [scope])
    expect(await check(tenantId)).toEqual([{ seq: null }])
    expect(await check(otherId)).toEqual([{ seq: null }])
    expect(await check(null)).toEqual([{ seq: null }])
    expect(await tenantSql(tenantId, async tx => {
      await tx.query("SET LOCAL TIME ZONE 'Asia/Kolkata'")
      return tx.query('SELECT core.audit_chain_first_problem($1)::text AS seq', [tenantId])
    })).toEqual([{ seq: null }])
    expect(await tenantSql(otherId, tx => tx.query('SELECT tenant_id FROM core.audit_chain'))).toEqual([{ tenant_id: otherId }])
    await expect(tenantSql(tenantId, tx => tx.query('UPDATE core.audit_chain SET hash = previous_hash'))).rejects.toMatchObject({ code: '42501' })
    await expect(pool.query("UPDATE core.audit_log SET action = 'fixture' WHERE tenant_id = $1", [tenantId])).rejects.toMatchObject({ code: '55000' })

    await pool.transaction(async tx => {
      await tx.query('ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_append_only')
      await tx.query("UPDATE core.audit_log SET action = 'fixture' WHERE tenant_id = $1 AND seq = 1", [tenantId])
      await tx.query('ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_append_only')
    })
    expect(await check(tenantId)).toEqual([{ seq: '1' }])
    expect(await check(otherId)).toEqual([{ seq: null }])
  })
})
