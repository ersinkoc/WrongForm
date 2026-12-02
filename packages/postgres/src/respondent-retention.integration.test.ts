import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prunes only aged respondent records when the installation enables its worker', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 132)
    const { tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const locked = newId('rs')
    const expired = Array.from({ length: 102 }, () => newId('rs'))
    const recentPhone = expired[0] ?? expect.unreachable('Missing expiry fixture')
    const recentSession = newId('rs')
    const recentRecord = newId('rs')
    const liveSession = newId('rs')
    const allSessions = [locked, ...expired, recentSession, recentRecord, liveSession]
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, emptySchema('tr')])
    await pool.query(`
      INSERT INTO core.respondent_sessions (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, locale, started_at, last_seen_at, expires_at)
      SELECT id,$1,$2,$3,$4,md5(id) || md5(id),now() - INTERVAL '60 days','tr',now() - INTERVAL '60 days',now() - INTERVAL '60 days',
        CASE WHEN id = $6 THEN now() + INTERVAL '1 day' WHEN id = $7 THEN now() - INTERVAL '719 hours'
          ELSE now() - INTERVAL '721 hours' END
      FROM unnest($5::text[]) AS id
    `, [tenantId, formId, versionId, 'lnk_public_' + formId, allSessions, liveSession, recentSession])
    await pool.query(`
      INSERT INTO core.respondent_drafts (session_id, tenant_id, values, expires_at)
      SELECT id,$1,'{}',CASE WHEN id = $3 THEN now() - INTERVAL '719 hours' ELSE now() - INTERVAL '721 hours' END
      FROM unnest($2::text[]) AS id
    `, [tenantId, allSessions, recentRecord])
    await pool.query(`
      INSERT INTO core.respondent_verifications (session_id, tenant_id, channel, nonce, code_hash, recipient_ciphertext, key_version, issued_at, expires_at)
      SELECT session_id,tenant_id,'email',repeat('A',43),repeat('a',64),decode(repeat('00',40),'hex'),1,expires_at - INTERVAL '5 minutes',expires_at
      FROM core.respondent_drafts WHERE tenant_id = $1
      UNION ALL SELECT $2,$1,'phone',repeat('B',43),repeat('b',64),decode(repeat('00',40),'hex'),1,
        now() - INTERVAL '720 hours', now() - INTERVAL '719 hours 55 minutes'
    `, [tenantId, recentPhone])
    const sessions = () => pool.query('SELECT id, token_hash, expires_at FROM core.respondent_sessions WHERE tenant_id = $1 ORDER BY id', [tenantId])
    const drafts = () => pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])
    const verifications = () => pool.query('SELECT session_id, channel FROM core.respondent_verifications WHERE tenant_id = $1', [tenantId])
    const name = 'core.respondents.retention'
    const schedules = () => pool.query('SELECT cron, timezone, key FROM pgboss.schedule WHERE name = $1', [name])
    const initialSessions = await sessions()
    const start = async (enabled: boolean) => {
      const queue = new PostgresJobQueue(url, () => {})
      const worker = await startConfiguredServer({
        config: { publicUrl: 'https://forms.example.test', mode: 'worker', database: { url }, storage: { default: 'local' },
          masterKey: masterKey.toString('base64'), ...(enabled && { maintenance: { pruneRespondentRecords: true } }) },
        database: identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins']), directory: process.cwd(), installationPool: pool,
        queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
      })
      return { queue, worker }
    }
    const disabled = await start(false)
    try {
      expect(await schedules()).toEqual([])
      expect(await drafts()).toHaveLength(allSessions.length)
      expect(await verifications()).toHaveLength(allSessions.length + 1)
    } finally { await disabled.worker.stop() }
    const enabled = await start(true)
    const tick = async (key: string) => {
      const id = await enabled.queue.send(name, { kind: 'cron' }, { singletonKey: key, retryLimit: 0 })
      expect(id).toBeTruthy()
      await expect.poll(async () => (await pool.query('SELECT state FROM pgboss.job WHERE name = $1 AND id = $2', [name, id]))[0]?.state,
        { timeout: 5000 }).toBe('completed')
    }
    const retained = [recentRecord, recentSession, liveSession].map(session_id => ({ session_id }))
    try {
      expect(await schedules()).toEqual([{ cron: '0 4 * * *', timezone: 'UTC', key: 'wrongform-core' }])
      await pool.transaction(async tx => {
        await tx.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, locked])
        await tick('locked')
        expect(await drafts()).toEqual(expect.arrayContaining([...retained, { session_id: locked }]))
        expect(await drafts()).toHaveLength(4)
      })
      await tick('unlocked')
      await tick('repeated')
      expect(await drafts()).toHaveLength(3)
      expect(await drafts()).toEqual(expect.arrayContaining(retained))
      expect(await verifications()).toHaveLength(4)
      expect(await verifications()).toEqual(expect.arrayContaining([
        ...retained.map(row => ({ ...row, channel: 'email' })), { session_id: recentPhone, channel: 'phone' },
      ]))
      expect(await sessions()).toEqual(initialSessions)
    } finally { await enabled.worker.stop() }
    const restored = await start(false)
    try { expect(await schedules()).toEqual([]) } finally { await restored.worker.stop() }
  })
}, 30_000)
