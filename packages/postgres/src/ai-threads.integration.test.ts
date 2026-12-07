import { v } from '@oxog/vld'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores scoped AI threads with bounded histories and immutable ownership', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const [membership] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1', [tenantId])
    const userId = v.string().parse(membership?.user_id)
    const other = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id, name, slug, status, plan_id) VALUES ($1,'Other','other-thread','active','realtime-test')", [other])
    const id = newId('ath')
    const insert = (scope: string, subjectType: string, messages: unknown) => database.withTenant(scope, sql => sql.query(`
      INSERT INTO core.ai_threads (id, tenant_id, user_id, subject_type, subject_id, feature, messages)
      VALUES ($1, $2, $3, $4, $5, 'builder.chat', $6::text::jsonb) RETURNING revision::text
    `, [id, tenantId, userId, subjectType, formId, JSON.stringify(messages)]))
    const message = { role: 'user', content: 'Synthetic question', at: '2026-03-16T08:30:12Z' }
    await expect(insert(other, 'form', [])).rejects.toMatchObject({ code: '42501' })
    await expect(insert(tenantId, 'unknown', [])).rejects.toMatchObject({ code: '23514' })
    await expect(insert(tenantId, 'form', {})).rejects.toMatchObject({ code: '23514' })
    await expect(insert(tenantId, 'form', Array.from({ length: 201 }, () => message))).rejects.toMatchObject({ code: '23514' })
    expect(await insert(tenantId, 'form', [message])).toEqual([{ revision: '1' }])

    await expect(database.withTenant(other, sql => sql.query('SELECT id FROM core.ai_threads WHERE tenant_id = $1', [tenantId])))
      .resolves.toEqual([])
    await expect(database.withTenant(tenantId, sql => sql.query(
      'UPDATE core.ai_threads SET tenant_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, other],
    ))).rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, sql => sql.query(
      'UPDATE core.ai_threads SET revision = 0 WHERE tenant_id = $1 AND id = $2', [tenantId, id],
    ))).rejects.toMatchObject({ code: '23514' })
    await expect(database.withTenant(tenantId, sql => sql.query(`
      UPDATE core.ai_threads SET messages = $3::text::jsonb, revision = revision + 1, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND id = $2 AND revision = 1 RETURNING messages, revision::text
    `, [tenantId, id, JSON.stringify([message, { ...message, role: 'assistant' }])])))
      .resolves.toEqual([{ messages: [message, { ...message, role: 'assistant' }], revision: '2' }])
  })
}, 35_000)
