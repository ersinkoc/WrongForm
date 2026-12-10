import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkStructural, formSchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('seeds demo plans and an owned workspace tree exactly once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-demo-seed-'))
  try {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const path = join(directory, 'database-url')
      await writeFile(path, url, { mode: 0o600 })
      const seed = (...options: string[]) => runInstallationCli(['seed-demo', '--database-url-file', path, ...options])
      const empty = await seed()
      expect(empty.code).toBe(1)
      expect(empty.stderr).toContain('demo.owner_required')
      expect(await pool.query('SELECT id FROM core.plans')).toEqual([])

      const owner = newId('usr')
      await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
        ($1, 'Owner', 'owner@example.test', true), ($2, 'Other', 'other@example.test', true)`, [owner, newId('usr')])
      expect((await seed()).stderr).toContain('demo.owner_required')
      await pool.query("ALTER TABLE core.workspaces ADD CONSTRAINT fixture_incomplete_seed CHECK (name <> 'Satın Alma') NOT VALID")
      try {
        expect((await seed('--owner-email', 'owner@example.test')).code).toBe(1)
        expect(await pool.query('SELECT id FROM core.plans')).toEqual([])
        expect(await pool.query('SELECT id FROM core.tenants')).toEqual([])
        expect(await pool.query('SELECT id FROM core.outbox')).toEqual([])
      } finally { await pool.query('ALTER TABLE core.workspaces DROP CONSTRAINT fixture_incomplete_seed') }
      const [first, retry] = await Promise.all([seed('--owner-email', 'owner@example.test'), seed('--owner-email', 'owner@example.test')])
      expect(first.code, first.stderr).toBe(0)
      expect(retry.code, retry.stderr).toBe(0)
      expect([JSON.parse(first.stdout), JSON.parse(retry.stdout)]).toEqual(expect.arrayContaining([
        expect.objectContaining({ created: true }), expect.objectContaining({ created: false }),
      ]))
      const tenants = await pool.query(`SELECT t.id, t.name, t.plan_id, m.user_id, r.key FROM core.tenants t
        JOIN core.memberships m ON m.tenant_id = t.id JOIN core.roles r ON r.tenant_id = t.id AND r.id = m.role_id
        WHERE t.slug = 'wrongform-demo' AND m.status = 'active'`)
      expect(tenants).toEqual([{ id: expect.stringMatching(/^tnt_/u), name: 'WrongForm Demo', plan_id: 'demo-team', user_id: owner, key: 'owner' }])
      const tenantId = String(tenants[0]?.id)
      const workspaces = await pool.query(`SELECT child.name, parent.name AS parent FROM core.workspaces child
        LEFT JOIN core.workspaces parent ON parent.tenant_id = child.tenant_id AND parent.id = child.parent_id
        WHERE child.tenant_id = $1 ORDER BY child.name`, [tenantId])
      expect(workspaces).toEqual(expect.arrayContaining(['İnsan Kaynakları', 'Operasyon', 'Satın Alma'].map(name => ({ name, parent: 'Root' }))))
      expect(workspaces).toHaveLength(4)
      const events = await pool.query(`SELECT type, tenant_id, payload->'actor'->>'type' AS actor FROM core.outbox ORDER BY type`)
      expect(events.map(event => event.type)).toEqual([
        'member.joined', 'plan.created', 'plan.created', 'plan.created', 'tenant.created', 'workspace.created', 'workspace.created', 'workspace.created',
      ])
      expect(events.every(event => event.actor === 'system' && event.tenant_id === (event.type === 'plan.created' ? null : tenantId))).toBe(true)
      await pool.query(`UPDATE core.plans SET name = 'Custom starter' WHERE id = 'demo-starter'`)
      await pool.query(`UPDATE core.workspaces SET name = 'Custom operations' WHERE tenant_id = $1 AND name = 'Operasyon'`, [tenantId])
      expect((await seed('--owner-email', 'owner@example.test')).code).toBe(0)
      expect((await seed('--owner-email', 'other@example.test')).stderr).toContain('demo.tenant_conflict')
      expect(await pool.query('SELECT id, name FROM core.plans ORDER BY id')).toEqual([
        { id: 'demo-business', name: 'Business' }, { id: 'demo-starter', name: 'Custom starter' }, { id: 'demo-team', name: 'Team' },
      ])
      expect(await pool.query(`SELECT name FROM core.workspaces WHERE tenant_id = $1 AND name = 'Custom operations'`, [tenantId])).toHaveLength(1)
      expect(await pool.query('SELECT id FROM core.outbox')).toHaveLength(events.length)
      expect(await pool.query('SELECT id FROM core.forms')).toEqual([])
      await pool.query(`
        INSERT INTO core.plugin_installations (plugin_id, package_name, version, trust, manifest, status)
        VALUES ('core-fields', '@wrongform/plugin-core-fields', '0.3.0', 'core', '{}', 'installed')
      `)
      await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, 'core-fields', true)`, [tenantId])
      const oldFields = await seed('--owner-email', 'owner@example.test')
      expect(oldFields.code, oldFields.stderr).toBe(0)
      expect(JSON.parse(oldFields.stdout)).not.toHaveProperty('sampleFormId')
      await pool.query(`UPDATE core.plugin_installations SET version = '0.4.0' WHERE plugin_id = 'core-fields'`)
      await pool.query("UPDATE core.plans SET limits = limits || '{\"forms\":0}'::jsonb WHERE id = 'demo-team'")
      const atCapacity = await seed('--owner-email', 'owner@example.test')
      expect(atCapacity.code, atCapacity.stderr).toBe(0)
      expect(JSON.parse(atCapacity.stdout)).not.toHaveProperty('sampleFormId')
      await pool.query("UPDATE core.plans SET limits = limits || '{\"forms\":1}'::jsonb WHERE id = 'demo-team'")
      await pool.query("UPDATE core.tenants SET db_target = 'dedicated:demo-fixture' WHERE id = $1", [tenantId])
      const assigned = await seed('--owner-email', 'owner@example.test')
      expect(assigned.code, assigned.stderr).toBe(0)
      expect(JSON.parse(assigned.stdout)).not.toHaveProperty('sampleFormId')
      expect(await pool.query('SELECT id FROM core.forms')).toEqual([])
      await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenantId])
      await pool.query(`
        INSERT INTO core.plugin_installations (plugin_id, package_name, version, trust, manifest, status)
        VALUES ('core-functions', '@wrongform/plugin-core-functions', '0.1.0', 'core', '{}', 'installed')
      `)
      const attempts = await Promise.all([seed('--owner-email', 'owner@example.test'), seed('--owner-email', 'owner@example.test')])
      for (const result of attempts) expect(result.code, result.stderr).toBe(0)
      const standard = () => pool.query("SELECT enabled FROM core.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'core-functions'", [tenantId])
      expect(await standard()).toEqual([{ enabled: true }])
      await pool.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'core-functions'", [tenantId])
      const [sample] = await pool.query(`
        SELECT f.id, f.tenant_id, f.slug, f.title, f.status, f.current_version_id, f.created_by, f.draft_schema, w.parent_id
        FROM core.forms f JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id
      `)
      if (typeof sample?.id !== 'string') throw new Error('Expected the seeded sample form')
      expect(sample).toMatchObject({
        id: expect.stringMatching(/^frm_/u), tenant_id: tenantId, slug: 'demo-ekip-talebi', title: 'Örnek ekip talebi',
        status: 'draft', current_version_id: null, created_by: owner, parent_id: null,
      })
      const draft = formSchema.parse(sample.draft_schema)
      expect(checkStructural(draft)).toEqual([])
      expect(draft.settings).toMatchObject({ defaultLocale: 'tr', mode: 'wizard', wizard: { validateOnNext: true } })
      expect(draft.pages.map(page => page.title?.tr)).toEqual(['Talebin ayrıntıları', 'Planlama'])
      expect(Object.values(draft.nodes)).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'core-fields/rating', key: 'urgency' }),
        expect.objectContaining({ type: 'core-fields/textarea', logic: { visible: 'urgency >= 4', required: true } }),
        expect.objectContaining({ type: 'core-fields/time', props: { min: '08:00', max: '18:00', stepMinutes: 15 } }),
      ]))
      for (const result of attempts) expect(JSON.parse(result.stdout)).toMatchObject({ sampleFormId: sample.id, created: false })
      const changedDraft = { ...draft, pages: draft.pages.map((page, index) => index ? page : { ...page, title: { tr: 'Güncel başlık' } }) }
      await pool.query(`
        UPDATE core.forms SET slug = 'custom-sample', title = 'Custom sample', draft_rev = 1, draft_schema = $3::jsonb
        WHERE tenant_id = $1 AND id = $2
      `, [tenantId, sample.id, changedDraft])
      const afterEdit = await seed('--owner-email', 'owner@example.test')
      expect(afterEdit.code, afterEdit.stderr).toBe(0)
      expect(JSON.parse(afterEdit.stdout)).toMatchObject({ sampleFormId: sample.id })
      expect(await standard()).toEqual([{ enabled: false }])
      expect(await pool.query("SELECT id, slug, title, draft_rev::text, draft_schema FROM core.forms")).toEqual([
        { id: sample.id, slug: 'custom-sample', title: 'Custom sample', draft_rev: '1', draft_schema: changedDraft },
      ])
      expect(await pool.query(`SELECT tenant_id, payload->'subject'->>'id' AS subject_id FROM core.outbox WHERE type = 'form.created'`)).toEqual([
        { tenant_id: tenantId, subject_id: sample.id },
      ])
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)
