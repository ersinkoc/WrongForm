import { emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { createProtectedResponseValues, inspectResponseProtectionBatch, sealLegacyResponseBatch } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('seals bounded legacy batches with stable revisions and a scoped receipt', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 57)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const protection = createProtectedResponseValues(keys, () => 'a'.repeat(64))
    const receiptBytes = Buffer.alloc(56, 42)
    const receipt = { encrypt: vi.fn(() => ({ ciphertext: receiptBytes, keyVersion: 1 })) }
    const versionId = newId('fv')
    const original = emptySchema('en')
    const page = original.pages[0] ?? expect.unreachable('Expected a page')
    const field = { typeVersion: 1, props: {}, layout: { span: 12 }, kind: 'field' } as const
    const publication: typeof original = {
      ...original,
      pages: [{ ...page, children: ['nd_A', 'nd_B'] }],
      nodes: {
        nd_A: { ...field, id: 'nd_A', key: 'name', type: 'core-fields/text' },
        nd_B: { ...field, id: 'nd_B', key: 'recipient', type: 'core-fields/email', sensitive: true },
      },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, publication])
    const recipient = 'participant@example.test'
    const values = { name: 'Participant', recipient }
    const [unverified, verified, publicOnly] = Array.from({ length: 3 }, () => newId('sub')).sort()
    if (!unverified || !verified || !publicOnly) return expect.unreachable('Expected three response identifiers')
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, respondent_email, verified_email_hash)
      VALUES ($1,$4,$5,$6,1,$7::jsonb,'{}',$8,NULL),
             ($2,$4,$5,$6,2,$7::jsonb,'{}',$8,$10),
             ($3,$4,$5,$6,3,$9::jsonb,'{}',NULL,NULL)
    `, [unverified, verified, publicOnly, tenantId, formId, versionId, values, recipient, { name: 'Visible only' }, 'f'.repeat(64)])
    const batch = (limit: number, after?: string) => sealLegacyResponseBatch(database, protection, receipt, tenantId, limit, after)
    const rows = () => pool.query(`
      SELECT id, "values", revision, content_revision, updated_at, key_version, encrypted_values, respondent_email,
        receipt_recipient, protected_email_hashes
      FROM core.submissions WHERE tenant_id = $1 ORDER BY id
    `, [tenantId])
    const originalRows = await rows()
    const [before] = originalRows
    const inspect = (limit: number, after?: string) =>
      database.withTenant(tenantId, tx => inspectResponseProtectionBatch(tx, tenantId, limit, after))
    const inspection = await inspect(1)
    expect(inspection).toEqual({ scanned: 1, sealRequired: 1, sealedWithPlaintext: 0, next: unverified })
    expect(JSON.stringify(inspection)).not.toContain(recipient)
    expect(await inspect(3, unverified)).toEqual({ scanned: 2, sealRequired: 1, sealedWithPlaintext: 0, next: null })
    expect(await rows()).toEqual(originalRows)
    const otherTenant = newId('tnt')
    expect(await sealLegacyResponseBatch(database, protection, receipt, otherTenant, 3)).toEqual({ scanned: 0, sealed: 0, next: null })
    expect(await database.withTenant(otherTenant, tx => inspectResponseProtectionBatch(tx, otherTenant, 3)))
      .toEqual({ scanned: 0, sealRequired: 0, sealedWithPlaintext: 0, next: null })

    await expect(sealLegacyResponseBatch(database, {
      async seal(tx, address, schema, data) {
        if (address.submissionId === verified) throw new Error('Cancel this group')
        return protection.seal(tx, address, schema, data)
      },
    }, receipt, tenantId, 3)).rejects.toThrow('Cancel this group')
    expect((await rows())[0]).toEqual(before)
    receipt.encrypt.mockClear()

    expect(await batch(1)).toEqual({ scanned: 1, sealed: 1, next: unverified })
    expect(await batch(3, unverified)).toEqual({ scanned: 2, sealed: 1, next: null })
    expect(await batch(3)).toEqual({ scanned: 1, sealed: 0, next: null })
    const [sealed, keptContact, clear] = await rows()
    expect(receipt.encrypt).toHaveBeenCalledExactlyOnceWith(tenantId, unverified, recipient)
    expect(sealed).toMatchObject({
      values: { name: 'Participant' }, revision: before?.revision, content_revision: before?.content_revision,
      updated_at: before?.updated_at, key_version: 1, respondent_email: null, receipt_recipient: receiptBytes,
      protected_email_hashes: ['a'.repeat(64)],
    })
    expect(keptContact).toMatchObject({ values: { name: 'Participant' }, respondent_email: recipient, receipt_recipient: null })
    expect(clear).toMatchObject({ values: { name: 'Visible only' }, key_version: null })
    const cipher = sealed?.encrypted_values
    if (!(cipher instanceof Uint8Array)) return expect.unreachable('Expected a protected envelope')
    expect(await database.withTenant(tenantId, tx => protection.open(tx, { tenantId, submissionId: unverified }, publication,
      { values: { name: 'Participant' }, encryptedValues: cipher, keyVersion: 1 }))).toEqual(values)
    const audit = await pool.query(`
      SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.legacy_encryption_sealed'
    `, [tenantId])
    expect(await inspect(10)).toEqual({ scanned: 3, sealRequired: 0, sealedWithPlaintext: 0, next: null })
    await pool.query('UPDATE core.submissions SET "values" = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenantId, unverified, values])
    expect(await inspect(10)).toEqual({ scanned: 3, sealRequired: 0, sealedWithPlaintext: 1, next: null })
    expect(audit).toHaveLength(2)
    expect(audit).toContainEqual({ data: { submissionIds: [unverified] } })
    expect(audit).toContainEqual({ data: { submissionIds: [verified] } })
  })
})
