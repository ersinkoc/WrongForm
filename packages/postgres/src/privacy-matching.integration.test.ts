import { createHmac, hkdfSync } from 'node:crypto'
import { createWrongformKernel, emptySchema, migrateSchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import { createPrivacySubmissionMatcher, createProtectedResponseValues } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('matches stored typed emails in the original publication using one tenant snapshot', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 121)
    const keyRing = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const base = emptySchema('tr')
    const email = 'subject@example.test'
    const root = newId('nd')
    const details = newId('nd')
    const inner = newId('nd')
    const notes = newId('nd')
    const field = { kind: 'field', type: 'core-fields/email', typeVersion: 1, props: {}, layout: { span: 12 } }
    const fixture = {
      ...base, pages: base.pages.map(page => ({ ...page, children: [root, details, notes] })), nodes: {
        [root]: { ...field, id: root, key: 'root_email' }, [notes]: { ...field, id: notes, key: 'notes', type: 'core-fields/text' },
        [details]: { ...field, id: details, key: 'details', kind: 'repeat', type: 'core-fields/repeat', props: { max: 4 }, children: [inner] },
        [inner]: { ...field, id: inner, key: 'email', sensitive: true },
      },
    }
    const newest = { ...fixture, nodes: { ...fixture.nodes, [root]: { ...field, id: root, key: 'root_email', type: 'core-fields/text' } } }
    const old = newId('fv')
    const current = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$5::jsonb,'old','{}',0,'test'), ($4,$1,$2,2,$6::jsonb,'current','{}',0,'test')`,
    [tenantId, formId, old, current, fixture, newest])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'archived' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, current])
    const moment = new Date()
    let number = 0
    async function record(values: Readonly<Record<string, unknown>>, version = old, address: string | null = null, hidden = false, anonymized = false) {
      const id = newId('sub')
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta,respondent_email,deleted_at,anonymized_at)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,'{}',$7,$8,$9)`,
      [id, tenantId, formId, version, ++number, values, address, hidden ? moment : null, anonymized ? moment : null])
      return id
    }
    const expected = new Set([
      await record({ root_email: 'SUBJECT@Example.test' }),
      await record({ details: [{ email: 'other@example.test' }, { email }] }, current),
      await record({ root_email: email, details: [{ email }] }, old, email),
      await record({}, current, 'subject@EXAMPLE.test', true),
    ])
    await record({ root_email: email }, current)
    await record({ notes: email })
    await record({ root_email: ['not a scalar email', email], details: { email } })
    await record({ root_email: email }, old, email, false, true)

    const otherTenant = newId('tnt')
    const otherForm = newId('frm')
    const otherWorkspace = newId('ws')
    const otherVersion = newId('fv')
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,'other-match','Other tenant','active','realtime-test')", [otherTenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Elsewhere')", [otherWorkspace, otherTenant])
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      VALUES ($1,$2,$3,'Other form','other-form','draft',$4::jsonb,'test')`, [otherForm, otherTenant, otherWorkspace, fixture])
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'foreign','{}',0,'test')`, [otherVersion, otherTenant, otherForm, fixture])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta, respondent_email)
      VALUES ($1,$2,$3,$4,1,$5::jsonb,'{}',$6)`, [newId('sub'), otherTenant, otherForm, otherVersion, { root_email: email }, email])

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys: keyRing, hookLogger: { warn() {}, error() {} } })
    try {
      const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
      const requestId = newId('gdr')
      const subject = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.gdpr-subject.v1', 32))
      const emailHash = (tenantId: string, value: string) => createHmac('sha256', subject).update(JSON.stringify([tenantId, value])).digest('hex')
      const hash = emailHash(tenantId, email)
      const publication = migrateSchema(fixture)
      if (!publication.success) expect.unreachable('Expected the publication')
      const protection = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])), emailHash)
      const sealedId = await record({}, old)
      const erasedId = await record({}, old)
      for (const id of [sealedId, erasedId]) {
        await database.withTenant(tenantId, async tx => {
          const storage = await protection.seal(tx, { tenantId, submissionId: id }, publication.data, { details: [{ email: ' SUBJECT@Example.test ' }] })
          expect(storage).toMatchObject({ values: { details: [{}] }, protectedEmailHashes: [hash] })
          await tx.query(`UPDATE core.submissions SET "values" = $3::jsonb, encrypted_values = $4::bytea, key_version = $5,
            protected_email_hashes = $6::text[] WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id, storage.values, storage.encryptedValues, storage.keyVersion, storage.protectedEmailHashes ?? []])
        })
      }
      await pool.query('UPDATE core.submissions SET anonymized_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, erasedId])
      expect(await pool.query('SELECT protected_email_hashes FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, erasedId]))
        .toEqual([{ protected_email_hashes: [] }])
      expected.add(sealedId)
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [requestId, tenantId, hash])
      await secrets.put({ tenantId, owner: 'core-gdpr', name: requestId }, email)
      const match = createPrivacySubmissionMatcher(database, secrets, masterKey)
      const found: string[] = []
      let inserted = false
      await match(tenantId, requestId, async (rows, snapshot) => {
        expect(rows.length).toBeGreaterThan(0)
        expect(rows.length).toBeLessThanOrEqual(2)
        expect((await snapshot.query('SHOW transaction_isolation'))[0]?.transaction_isolation).toBe('repeatable read')
        expect((await snapshot.query('SHOW transaction_read_only'))[0]?.transaction_read_only).toBe('on')
        found.push(...rows.map(row => row.id))
        expect(rows.every(row => row.formId === formId)).toBe(true)
        if (!inserted) {
          inserted = true
          await record({ root_email: email })
        }
      }, { batchSize: 2 })
      expect(found).toHaveLength(expected.size)
      expect(new Set(found)).toEqual(expected)
      await expect(match(otherTenant, requestId, () => { throw new Error('Foreign rows must be hidden') }))
        .rejects.toMatchObject({ code: 'gdpr.request.not_found' })
      await secrets.put({ tenantId, owner: 'core-gdpr', name: requestId }, 'incorrect@example.test')
      await expect(match(tenantId, requestId, () => { throw new Error('An invalid subject must not match') }))
        .rejects.toMatchObject({ code: 'gdpr.subject_unavailable' })
      await secrets.put({ tenantId, owner: 'core-gdpr', name: requestId }, email)
      const damaged = newId('fv')
      const cycle = { ...base, pages: base.pages.map(page => ({ ...page, children: [details] })), nodes: {
        [details]: { ...field, id: details, kind: 'section', type: 'core-fields/section', children: [details] },
      } }
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,3,$4::jsonb,'damaged','{}',0,'test')`, [damaged, tenantId, formId, cycle])
      await record({}, damaged, email)
      await expect(match(tenantId, requestId, () => {})).rejects.toMatchObject({ code: 'gdpr.invalid_publication' })
    } finally { await kernel.stop() }
  })
}, 20_000)
