import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const migration = '0028_access_links.sql'
const postgresTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')

async function migrateExistingForms(pool: DatabasePool) {
  const prior = await mkdtemp(join(tmpdir(), 'wrongform-before-access-links-'))
  try {
    const installed = new URL('../../kernel/migrations/', import.meta.url)
    const files = (await readdir(installed)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
    await Promise.all(files.map(name => copyFile(new URL(name, installed), join(prior, name))))
    await runCoreMigrations(pool, prior)
  } finally { await rm(prior, { recursive: true, force: true }) }
}

async function otherTenantForm(pool: DatabasePool, tenantId: string, formId: string) {
  const other = newId('tnt')
  const workspace = newId('ws')
  const otherForm = newId('frm')
  await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-links', 'Other', 'active', 'realtime-test')", [other])
  await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other workspace')", [workspace, other])
  await pool.query(`
    INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
    SELECT $3, $4, $5, title, slug, status, draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
  `, [tenantId, formId, otherForm, other, workspace])
  return { other, otherForm }
}

postgresTest('backfills and synchronizes a public link with old and new tenant forms', async () => {
  await withTestDatabase(async ({ pool }) => {
    await migrateExistingForms(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const { other, otherForm } = await otherTenantForm(pool, tenantId, formId)
    await expect(runCoreMigrations(pool)).resolves.toMatchObject({ applied: expect.arrayContaining([migration]) })
    const links = 'SELECT id, tenant_id, form_id, kind, slug, status, used_count, token_hash FROM core.access_links ORDER BY slug'
    const defaultId = 'lnk_public_' + formId
    const expected = { id: defaultId, tenant_id: tenantId, form_id: formId, kind: 'public', slug: 'realtime-form',
      status: 'active', used_count: 0, token_hash: null }

    await expect(database.withTenant(tenantId, tx => tx.query(links))).resolves.toEqual([expected])
    await expect(database.withTenant(other, tx => tx.query(links))).resolves.toEqual([{
      ...expected, id: 'lnk_public_' + otherForm, tenant_id: other, form_id: otherForm,
    }])

    const created = newId('frm')
    await database.withTenant(tenantId, async tx => {
      await tx.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        SELECT $3, tenant_id, workspace_id, 'Second form', 'second-form', 'draft', draft_schema, created_by
        FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, created])
      await tx.query("UPDATE core.access_links SET status = 'paused', used_count = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, defaultId])
      await tx.query("UPDATE core.forms SET slug = 'new-address' WHERE tenant_id = $1 AND id = $2", [tenantId, formId])
      expect(await tx.query(links)).toEqual([
        { ...expected, status: 'paused', used_count: 2, slug: 'new-address' },
        { ...expected, id: 'lnk_public_' + created, form_id: created, slug: 'second-form' },
      ])
      expect(await tx.query("UPDATE core.access_links SET status = 'revoked' WHERE tenant_id = $1 RETURNING id", [other])).toEqual([])
    })
    await expect(database.withTenant(other, tx => tx.query(links))).resolves.toMatchObject([{ slug: 'realtime-form', status: 'active' }])
    await expect(runCoreMigrations(pool)).resolves.toMatchObject({ applied: [] })
  })
})

postgresTest('keeps link kinds, token digests and form ownership valid in PostgreSQL', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const { otherForm } = await otherTenantForm(pool, tenantId, formId)
    const digest = 'a'.repeat(64)
    const insert = `
      INSERT INTO core.access_links (id, tenant_id, form_id, kind, token_hash, max_submissions, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, 'fixture')
    `
    await expect(pool.query(insert, [newId('lnk'), tenantId, formId, 'single_use', digest, null]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pool.query(insert, [newId('lnk'), tenantId, formId, 'single_use', 'plaintext', 1]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pool.query(insert, [newId('lnk'), tenantId, otherForm, 'single_use', digest, 1]))
      .rejects.toMatchObject({ code: '23503' })
    await expect(pool.query(insert, [newId('lnk'), tenantId, formId, 'expiring', digest, null]))
      .rejects.toMatchObject({ code: '23514' })
    const id = newId('lnk')
    await database.withTenant(tenantId, tx => tx.query(insert, [id, tenantId, formId, 'single_use', digest, 1]))
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.access_links WHERE tenant_id = $1 AND id = $2',
      [tenantId, id]))).rejects.toMatchObject({ code: '42501' })
    await expect(pool.query('SELECT slug, token_hash, max_submissions, used_count FROM core.access_links WHERE tenant_id = $1 AND id = $2',
      [tenantId, id])).resolves.toEqual([{ slug: null, token_hash: digest, max_submissions: 1, used_count: 0 }])
  })
})
