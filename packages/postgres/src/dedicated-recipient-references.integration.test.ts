import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const directory = fileURLToPath(new URL('../../kernel/migrations/', import.meta.url))
const migration = '0173_dedicated_recipient_references.sql'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('preserves canonical user links during a recipient reference upgrade', async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-before-recipient-references-'))
    try {
      const earlier = (await readdir(directory)).filter(name => /^\d{4}_.+\.sql$/u.test(name) && name < migration)
      await Promise.all(earlier.map(name => copyFile(join(directory, name), join(prior, name))))
      await runCoreMigrations(pool, prior)
    } finally { await rm(prior, { recursive: true, force: true }) }

    const [tenant, other] = [newId('tnt'), newId('tnt')]
    const [owner, member, missing] = [newId('usr'), newId('usr'), newId('usr')]
    const [thread, notice, digest] = [newId('ath'), newId('ntf'), newId('dg')]
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('recipient-fixture','Recipient fixture','{}')")
    await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES
      ($1,'recipient-fixture','Recipient fixture','recipient-fixture','active'),
      ($2,'recipient-other','Other fixture','recipient-fixture','active')`, [tenant, other])
    await pool.query(`INSERT INTO core.users (id,email,name) VALUES
      ($1,'recipient-owner@example.test','Owner'),($2,'recipient-member@example.test','Member')`, [owner, member])
    await pool.query(`INSERT INTO core.ai_threads (id,tenant_id,user_id,subject_type,subject_id,feature)
      VALUES ($2,$1,$3,'form','test-form','builder.generate')`, [tenant, thread, owner])
    await pool.query(`INSERT INTO core.notifications (id,tenant_id,user_id,kind,source_event_id,data)
      VALUES ($2,$1,$3,'task_assigned','recipient-fixture-event','{}')`, [tenant, notice, owner])
    await pool.query(`INSERT INTO core.workflow_email_digests (id,tenant_id,user_id,due_at)
      VALUES ($2,$1,$3,statement_timestamp())`, [other, digest, member])

    expect((await runCoreMigrations(pool)).applied).toContain(migration)
    const list = (tenantId: string) => pool.query(`SELECT user_id, primary_user_id FROM core.tenant_user_references
      WHERE tenant_id = $1 ORDER BY user_id`, [tenantId])
    expect(await list(tenant)).toEqual([{ user_id: owner, primary_user_id: owner }])
    expect(await list(other)).toEqual([{ user_id: member, primary_user_id: member }])
    await expect(pool.query('DELETE FROM core.users WHERE id = $1', [owner])).rejects.toMatchObject({ code: '23503' })

    const app = identityDatabase(pool)
    const add = (userId: string) => app.withTenant(tenant, tx => tx.query(`INSERT INTO core.notifications
      (id,tenant_id,user_id,kind,source_event_id,data) VALUES ($2,$1,$3,'task_assigned','recipient-new-event','{}')`,
    [tenant, newId('ntf'), userId]))
    await expect(add(missing)).rejects.toMatchObject({ code: '23503' })
    await add(member)
    expect(await list(tenant)).toEqual(expect.arrayContaining([
      { user_id: owner, primary_user_id: owner }, { user_id: member, primary_user_id: member },
    ]))
    await expect(app.withTenant(tenant, tx => tx.query('SELECT user_id FROM core.tenant_user_references WHERE tenant_id = $1', [other])))
      .resolves.toEqual([])
    await expect(app.withTenant(tenant, tx => tx.query('SELECT primary_user_id FROM core.tenant_user_references WHERE tenant_id = $1', [tenant])))
      .rejects.toMatchObject({ code: '42501' })
  })
}, 20_000)
