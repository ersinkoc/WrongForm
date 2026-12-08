import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { claimAccessLinkUse, createAccessToken, resolveAccessLink } from '@wrongform/server'
import type { DatabasePool } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm, seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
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
    const { tenantId, formId } = await seedRealtimeFormRows(pool)
    const database = identityDatabase(pool)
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
}, 20_000)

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


async function publishLinkFixture(pool: DatabasePool, tenantId: string, formId: string) {
  const versionId = newId('fv')
  const base = emptySchema('en')
  const schema = { ...base, settings: { ...base.settings, limits: { ...base.settings.limits,
    closedMessage: { en: 'Please try again tomorrow.' } } } }
  await pool.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($1, $2, $3, 1, $4::jsonb, 'fixture', '{}', 0, 'test')
  `, [versionId, tenantId, formId, schema])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
    [tenantId, formId, versionId])
  return { schema, versionId }
}

const instant = new Date('2026-03-01T10:00:00.000Z')
const publicLocator = { tenantSlug: 'realtime-test', slug: 'realtime-form' }

postgresTest('resolves public and private links from published tenant data and explains closed states', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const { otherForm } = await otherTenantForm(pool, tenantId, formId)
    const id = 'lnk_public_' + formId
    const lookup = (locator: unknown = publicLocator, now = instant) => resolveAccessLink(database, locator, now)
    await expect(lookup({ ...publicLocator, tenantSlug: 'unknown-tenant' })).resolves.toEqual({ kind: 'not_found' })
    await expect(lookup({ token: 'bad-token' })).resolves.toEqual({ kind: 'not_found' })
    await expect(lookup()).resolves.toEqual({ kind: 'closed', reason: 'form_closed' })

    const published = await publishLinkFixture(pool, tenantId, formId)
    await expect(lookup()).resolves.toMatchObject({ kind: 'open', link: { id, tenantId, formId, kind: 'public' },
      form: { id: formId, ...published, version: 1 } })
    await expect(lookup({ ...publicLocator, tenantSlug: 'other-links' })).resolves.toEqual({ kind: 'closed', reason: 'form_closed' })
    expect(otherForm).not.toBe(formId)

    const access = createAccessToken()
    const privateId = newId('lnk')
    await pool.query(`
      INSERT INTO core.access_links (id, tenant_id, form_id, kind, token_hash, prefill, locked_keys, recipient, created_by)
      VALUES ($1, $2, $3, 'personal', $4, '{"name":"Taylor"}', ARRAY['name'], '{"email":"person@example.test"}', 'test')
    `, [privateId, tenantId, formId, access.tokenHash])
    await expect(lookup({ token: access.token })).resolves.toMatchObject({ kind: 'open', link: {
      id: privateId, tenantId, formId, kind: 'personal', prefill: { name: 'Taylor' }, lockedKeys: ['name'],
    } })
    const privateLink = await lookup({ token: access.token })
    expect(JSON.stringify(privateLink)).not.toContain('person@example.test')
    expect(JSON.stringify(privateLink)).not.toContain(access.tokenHash)
    expect(await lookup({ token: access.token, ...publicLocator })).toEqual({ kind: 'not_found' })

    const updateStatus = (status: 'active' | 'paused' | 'revoked') =>
      pool.query('UPDATE core.access_links SET status = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, status])
    for (const reason of ['paused', 'revoked'] as const) {
      await updateStatus(reason)
      await expect(lookup()).resolves.toEqual({ kind: 'closed', reason, locale: 'en', locales: ['en'], message: { en: 'Please try again tomorrow.' } })
    }
    await updateStatus('active')
    const opening = new Date(instant.getTime() + 1_000)
    const closing = new Date(instant.getTime() + 2_000)
    await pool.query('UPDATE core.access_links SET opens_at = $3, closes_at = $4 WHERE tenant_id = $1 AND id = $2',
      [tenantId, id, opening, closing])
    await expect(lookup()).resolves.toMatchObject({ kind: 'closed', reason: 'not_open' })
    await expect(lookup(publicLocator, opening)).resolves.toMatchObject({ kind: 'open' })
    await expect(lookup(publicLocator, closing)).resolves.toMatchObject({ kind: 'closed', reason: 'expired' })
    expect(await pool.query('SELECT used_count FROM core.access_links WHERE tenant_id = $1 AND id = $2',
      [tenantId, id])).toEqual([{ used_count: 0 }])
    await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
    await expect(lookup(publicLocator, opening)).resolves.toEqual({ kind: 'not_found' })
    await expect(lookup({ token: access.token }, opening)).resolves.toEqual({ kind: 'not_found' })
  })
})

postgresTest('claims the single remaining use atomically and restores it when the surrounding transaction rolls back', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 127))
    const { other } = await otherTenantForm(pool, tenantId, formId)
    await publishLinkFixture(pool, tenantId, formId)
    const access = createAccessToken()
    const linkId = newId('lnk')
    await pool.query(`
      INSERT INTO core.access_links (id, tenant_id, form_id, kind, token_hash, max_submissions, created_by)
      VALUES ($1, $2, $3, 'single_use', $4, 1, 'test')
    `, [linkId, tenantId, formId, access.tokenHash])
    const use = (tenant: string) => database.withTenant(tenant, tx => claimAccessLinkUse(tx, tenant, linkId, instant))
    await expect(use(other)).resolves.toBeUndefined()
    await expect(database.withTenant(tenantId, async tx => {
      expect(await claimAccessLinkUse(tx, tenantId, linkId, instant)).toBe(1)
      throw new Error('test submission rolled back')
    })).rejects.toThrow('test submission rolled back')
    await expect(resolveAccessLink(database, { token: access.token }, instant)).resolves.toMatchObject({ kind: 'open' })
    const outcomes = await Promise.all([use(tenantId), use(tenantId)])
    expect(outcomes.filter(count => count === 1)).toHaveLength(1)
    expect(outcomes.filter(count => count === undefined)).toHaveLength(1)
    await expect(resolveAccessLink(database, { token: access.token }, instant))
      .resolves.toMatchObject({ kind: 'closed', reason: 'limit_reached' })
    await expect(use(tenantId)).resolves.toBeUndefined()
  })
})
