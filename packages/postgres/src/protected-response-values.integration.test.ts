import { emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { createProtectedResponseValues } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores the protected part of a response atomically and opens it only in its original scope', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const protector = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])))
    const versionId = newId('fv')
    const submissionId = newId('sub')
    const address = { tenantId, submissionId }
    const original = emptySchema('en')
    const page = original.pages[0] ?? expect.unreachable('Expected a page')
    const base = { typeVersion: 1, props: {}, layout: { span: 12 }, kind: 'field', type: 'core-fields/text' } as const
    const publication: ReturnType<typeof emptySchema> = {
      ...original,
      pages: [{ ...page, children: ['nd_public', 'nd_private'] }],
      nodes: {
        nd_public: { ...base, id: 'nd_public', key: 'note' },
        nd_private: { ...base, id: 'nd_private', key: 'identifier', sensitive: true },
      },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, publication])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])

    const respondent = { note: 'Visible note', identifier: 'Private fixture identifier' }
    const save = async (tx: SqlExecutor) => {
      const sealed = await protector.seal(tx, address, publication, respondent)
      await tx.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, encrypted_values, key_version, meta)
        VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::bytea,$7,'{}')
      `, [submissionId, tenantId, formId, versionId, sealed.values, sealed.encryptedValues, sealed.keyVersion])
      return sealed
    }
    await expect(database.withTenant(tenantId, async tx => {
      await save(tx)
      throw new Error('Cancel protected submission')
    })).rejects.toThrow('Cancel protected submission')
    expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
    expect(await pool.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])).toEqual([])

    const result = await database.withTenant(tenantId, save)
    expect(result.eventValues).toEqual({ note: 'Visible note', identifier: '[encrypted]' })
    const [persisted] = await pool.query(`
      SELECT values, encrypted_values AS "encryptedValues", key_version AS "keyVersion"
      FROM core.submissions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submissionId])
    expect(persisted).toEqual({ values: { note: 'Visible note' }, encryptedValues: result.encryptedValues, keyVersion: 1 })
    expect(Buffer.from(result.encryptedValues ?? []).includes(Buffer.from(respondent.identifier))).toBe(false)
    await expect(database.withTenant(tenantId, tx => protector.open(tx, address, publication, result))).resolves.toEqual(respondent)
    await expect(database.withTenant(tenantId, tx => protector.open(tx, { ...address, submissionId: newId('sub') }, publication, result)))
      .rejects.toMatchObject({ code: 'encryption.invalid_ciphertext' })
    await expect(database.withTenant(tenantId, tx => protector.open(tx, { ...address, tenantId: newId('tnt') }, publication, result)))
      .rejects.toMatchObject({ code: 'encryption.key_unavailable' })
    const legacy = { values: respondent, encryptedValues: null, keyVersion: null }
    await expect(database.withTenant(tenantId, tx => protector.open(tx, address, publication, legacy))).resolves.toEqual(respondent)
  })
})
