import { createHash } from 'node:crypto'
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
    const schema = { ...base, settings: { ...base.settings, locales: ['tr', 'en'] } }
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
      VALUES ($1,$2,$3,'single_use',$4,'{"name":"Taylor"}',ARRAY['name'],1,'fixture')
    `, [linkId, tenantId, formId, access.tokenHash])
    const location = await identifyAccessLink(database, { token: access.token }) ?? expect.unreachable('Missing link')
    const now = new Date('2030-01-03T08:00:00Z')
    const start = (expectedVersionId: string) => startRespondentSession({ database, location, now, expectedVersionId,
      requestedLocale: null, acceptLanguage: 'en-US;q=0.8,tr;q=0.5' })
    await expect(start(older)).resolves.toEqual({ kind: 'closed', reason: 'form_closed' })
    await publish(older)
    const opened = await start(older)
    expect(opened.kind).toBe('started')
    if (opened.kind !== 'started') return expect.unreachable('Expected respondent session')
    expect(opened.token).toMatch(/^rs_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/u)
    expect(opened.token.startsWith(opened.session.id + '.')).toBe(true)
    const digest = createHash('sha256').update(opened.token).digest('hex')
    const expires = new Date('2030-01-04T08:00:00Z')
    expect(opened.session).toMatchObject({ locale: 'en', nowAnchor: now, expiresAt: expires, initialValues: { name: 'Taylor' }, lockedKeys: ['name'] })
    expect(await pool.query(`
      SELECT tenant_id, form_version_id, token_hash, now_anchor, initial_values, locked_keys, expires_at
      FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2
    `, [tenantId, opened.session.id])).toEqual([{
      tenant_id: tenantId, form_version_id: older, token_hash: digest, now_anchor: now, initial_values: { name: 'Taylor' }, locked_keys: ['name'], expires_at: expires,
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
