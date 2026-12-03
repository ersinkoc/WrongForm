import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createAccessToken, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins an anonymous start to an open link and an unchanged publication without consuming it', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 113))
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('tr')
    const field = (key: string, url?: string) => {
      const id = newId('nd')
      return { id, kind: 'field' as const, type: url ? 'core-fields/hidden' : 'core-fields/text', typeVersion: 1, key,
        props: url ? { source: 'url', param: url } : {}, layout: { span: 12 },
        ...(url && { logic: { value: '$link.url.' + url } }) }
    }
    const fields = [field('name'), field('details'), field('campaign', 'tracking'), field('internal', 'internal_id')]
    const schema = {
      ...base, settings: { ...base.settings, locales: ['tr', 'en'] },
      nodes: Object.fromEntries(fields.map(node => [node.id, node])),
      pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })),
    }
    const resume = { ...schema, settings: { ...schema.settings, saveAndResume: { enabled: true, emailLink: true, ttlDays: 3 } } }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture','{}',0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
    `, [older, newer, tenantId, formId, schema, resume])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    const linkId = newId('lnk')
    const access = createAccessToken()
    await pool.query(`
      INSERT INTO core.access_links
        (id, tenant_id, form_id, kind, token_hash, prefill, locked_keys, max_submissions, created_by)
      VALUES ($1,$2,$3,'single_use',$4,'{"name":"Taylor","details":"Default","internal":"Owned","legacy":"old"}',ARRAY['name','internal','removed'],1,'fixture')
    `, [linkId, tenantId, formId, access.tokenHash])
    const location = await identifyAccessLink(database, { token: access.token }) ?? expect.unreachable('Missing link')
    const now = new Date('2030-01-03T08:00:00Z')
    const start = (expectedVersionId: string) => startRespondentSession({ database, location, now, expectedVersionId,
      requestedLocale: null, acceptLanguage: 'en-US;q=0.8,tr;q=0.5',
      urlPrefill: { name: 'Untrusted', details: 'From URL', tracking: 'Spring', internal_id: 'Do not accept', unlisted: 'Ignored' } })
    await expect(start(older)).resolves.toEqual({ kind: 'closed', reason: 'form_closed' })
    await publish(older)
    const opened = await start(older)
    expect(opened.kind).toBe('started')
    if (opened.kind !== 'started') return expect.unreachable('Expected respondent session')
    expect(opened.token).toMatch(/^rs_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/u)
    expect(opened.token.startsWith(opened.session.id + '.')).toBe(true)
    const digest = createHash('sha256').update(opened.token).digest('hex')
    const expires = new Date('2030-01-04T08:00:00Z')
    const initialValues = { name: 'Taylor', details: 'From URL', internal: 'Owned' }
    const linkContext = { prefill: { name: 'Taylor', details: 'Default', internal: 'Owned', legacy: 'old' },
      url: { details: 'From URL', tracking: 'Spring' } }
    expect(opened.session).toMatchObject({ locale: 'en', nowAnchor: now, expiresAt: expires, initialValues, linkContext, lockedKeys: ['name', 'internal'] })
    expect(await pool.query(`
      SELECT tenant_id, form_version_id, token_hash, now_anchor, initial_values, locked_keys, link_context, expires_at
      FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, opened.session.id])).toEqual([{
      tenant_id: tenantId, form_version_id: older, token_hash: digest, now_anchor: now, initial_values: initialValues, locked_keys: ['name', 'internal'], link_context: linkContext, expires_at: expires,
    }])

    await publish(newer)
    await expect(start(older)).resolves.toEqual({ kind: 'version_changed' })
    await pool.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND id = $2", [tenantId, linkId])
    await expect(start(newer)).resolves.toMatchObject({ kind: 'closed', reason: 'paused' })
    await pool.query("UPDATE core.access_links SET status = 'active' WHERE tenant_id = $1 AND id = $2", [tenantId, linkId])
    expect(await start(newer)).toMatchObject({ kind: 'started', form: { versionId: newer },
      session: { expiresAt: new Date('2030-01-06T08:00:00Z') } })
    expect(await pool.query('SELECT used_count FROM core.access_links WHERE tenant_id = $1 AND id = $2', [tenantId, linkId])).toEqual([{ used_count: 0 }])
    expect(await pool.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND link_id = $2', [tenantId, linkId])).toHaveLength(2)
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps prefill from sessions stored before link context existed', async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-before-respondent-link-context-'))
    const migration = '0030_respondent_link_context.sql'
    try {
      const installed = new URL('../../kernel/migrations/', import.meta.url)
      const names = (await readdir(installed)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
      await Promise.all(names.map(name => copyFile(new URL(name, installed), join(prior, name))))
      await runCoreMigrations(pool, prior)
    } finally { await rm(prior, { recursive: true, force: true }) }
    const { tenantId, formId, database } = await seedRealtimeForm(pool, Buffer.alloc(32, 114))
    const versionId = newId('fv')
    const sessionId = newId('rs')
    const initial = { name: 'Taylor' }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.respondent_sessions
        (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, initial_values, locale, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,statement_timestamp(),$7::jsonb,'en',statement_timestamp() + INTERVAL '1 day')
    `, [sessionId, tenantId, formId, versionId, 'lnk_public_' + formId, 'd'.repeat(64), initial]))
    await expect(runCoreMigrations(pool)).resolves.toMatchObject({ applied: [migration, '0031_respondent_verifications.sql', '0032_respondent_locale.sql', '0033_respondent_retention.sql', '0034_upload_storage.sql', '0035_upload_termination.sql', '0036_upload_completion.sql', '0037_upload_staging_cleanup.sql', '0038_form_media.sql', '0039_form_version_media.sql', '0040_file_scan.sql', '0041_submissions.sql', '0042_submission_write.sql', '0043_submitted_respondent_draft.sql', '0044_submissions_inbox_indexes.sql', '0045_saved_submission_views.sql', '0046_submission_metadata_updates.sql'] })
    await expect(database.withTenant(tenantId, tx => tx.query(
      'SELECT initial_values, link_context, verification_failures FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenantId, sessionId],
    ))).resolves.toEqual([{ initial_values: initial, link_context: { prefill: initial, url: {} }, verification_failures: 0 }])
  })
})
