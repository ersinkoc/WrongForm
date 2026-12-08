import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps one original webhook identity and separate replays independent of delivery state', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const webhook = newId('whk')
    const event = newId('evt')
    const initial = newId('dlv')
    const replay = newId('dlv')
    const abandoned = newId('dlv')
    const createdAt = '2024-02-13T04:05:06Z'
    const replayedAt = '2025-03-14T05:06:07Z'
    await database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.webhooks (id, tenant_id, name, url, events)
      VALUES ($1,$2,'Fixture','https://fixture.example.test',ARRAY['fixture.created'])
    `, [webhook, tenantId]))
    const insert = (tx: SqlExecutor, id: string, time: string, from?: string) => tx.query(`
      INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, created_at, replay_of)
      VALUES ($1,$2,$3,$4,'fixture.created',$5,'{}',$6,$7)
    `, [id, tenantId, webhook, event, 'a'.repeat(64), time, from ?? null])
    await database.withTenant(tenantId, tx => insert(tx, initial, createdAt))
    await database.withTenant(tenantId, tx => insert(tx, replay, replayedAt, initial))
    await expect(database.withTenant(tenantId, async tx => {
      await insert(tx, abandoned, replayedAt, initial)
      throw new Error('Cancel the delivery')
    })).rejects.toThrow('Cancel the delivery')
    const key = (id: string) => pool.query(`
      SELECT id, tenant_id AS "tenantId", webhook_id AS "webhookId", event_id AS "eventId",
        created_at AS "createdAt", replay_of AS "replayOf", xmin::text AS revision
      FROM core.webhook_delivery_keys WHERE tenant_id = $1 AND id = $2
    `, [tenantId, id])
    const originalKey = await key(initial)
    expect(originalKey).toMatchObject([{ id: initial, tenantId, webhookId: webhook, eventId: event, createdAt: new Date(createdAt), replayOf: null }])
    expect(await key(replay)).toMatchObject([{ id: replay, tenantId, webhookId: webhook, eventId: event, createdAt: new Date(replayedAt), replayOf: initial }])
    expect(await key(abandoned)).toEqual([])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.webhook_delivery_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(pool.query(`
      INSERT INTO core.webhook_delivery_keys (id, tenant_id, webhook_id, event_id, created_at)
      VALUES ($1,$2,$3,$4,$5)
    `, [newId('dlv'), tenantId, webhook, event, replayedAt])).rejects.toMatchObject({ code: '23505', constraint_name: 'webhook_delivery_keys_initial_event_idx' })
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.webhook_deliveries SET attempt_count = 1, status = 'succeeded', next_attempt_at = NULL
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, initial]))
    expect(await key(initial)).toEqual(originalKey)
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.webhook_deliveries SET created_at = $3 WHERE tenant_id = $1 AND id = $2
    `, [tenantId, replay, createdAt]))
    expect(await key(replay)).toMatchObject([{ id: replay, createdAt: new Date(createdAt), replayOf: initial }])
    await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2', [tenantId, replay]))
    expect(await key(replay)).toEqual([])
    expect(await key(initial)).toEqual(originalKey)
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills historical webhook delivery identities without exposing request data', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const webhook = newId('whk')
    const event = newId('evt')
    const original = 'dlv_' + '0'.repeat(25) + '1'
    const replay = 'dlv_' + '0'.repeat(25) + '2'
    const target = 'https://private-fixture.example.test'
    const payload = { value: 'private synthetic webhook content' }
    const changedAt = new Date('2024-06-14T05:06:07Z')
    await database.withPlatform('migrations', async tx => {
      await tx.query(`INSERT INTO core.webhooks (id, tenant_id, name, url, events)
        VALUES ($1,$2,'Fixture',$3,ARRAY['fixture.created'])`, [webhook, tenantId, target])
      await tx.query('ALTER TABLE core.webhook_deliveries DISABLE TRIGGER webhook_delivery_identity')
      await tx.query(`INSERT INTO core.webhook_deliveries
        (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, created_at, replay_of)
        VALUES ($1,$3,$4,$5,'fixture.created',$6,$7,'2024-02-13T04:05:06Z',NULL),
          ($2,$3,$4,$5,'fixture.created',$6,$7,'2024-03-13T04:05:06Z',$1)`,
      [original, replay, tenantId, webhook, event, 'a'.repeat(64), payload])
      await tx.query('ALTER TABLE core.webhook_deliveries ENABLE TRIGGER webhook_delivery_identity')
    })
    const keys = () => pool.query(`SELECT id, created_at AS "createdAt", replay_of AS "replayOf"
      FROM core.webhook_delivery_keys WHERE tenant_id = $1 ORDER BY id`, [tenantId])
    const folder = await mkdtemp(join(tmpdir(), 'wf-webhook-key-backfill-'))
    const file = join(folder, 'connection')
    const command = (...options: string[]) => runInstallationCli(['partitions', 'backfill-webhook-keys', '--database-url-file', file, ...options])
    try {
      await writeFile(file, url, { mode: 0o600 })
      await database.withPlatform('migrations', async tx => {
        await tx.query('UPDATE core.webhook_deliveries SET created_at = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, replay, changedAt])
        expect((await command()).code).not.toBe(0)
      })
      expect(await keys()).toEqual([{ id: replay, createdAt: changedAt, replayOf: original }])
      const start = await command('--limit', '1')
      expect(start.code, start.stderr).toBe(0)
      expect(JSON.parse(start.stdout)).toEqual({ inspected: 1, inserted: 1, next: original })
      const rest = await command('--after', original)
      expect(rest.code, rest.stderr).toBe(0)
      expect(JSON.parse(rest.stdout)).toEqual({ inspected: 1, inserted: 0, next: null })
      expect(rest.stdout + rest.stderr).not.toContain(target)
      expect(rest.stdout + rest.stderr).not.toContain(payload.value)
      expect(await keys()).toEqual([{ id: original, createdAt: new Date('2024-02-13T04:05:06Z'), replayOf: null },
        { id: replay, createdAt: changedAt, replayOf: original }])
      await pool.query(`UPDATE core.webhook_delivery_keys SET created_at = '2000-01-01T00:00:00Z' WHERE id = $1`, [replay])
      const conflict = await command('--after', original)
      expect(conflict.code).not.toBe(0)
      expect(conflict.stderr).toContain('partition.webhook_key_conflict')
    } finally { await rm(folder, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps new deliveries and retry state in a private monthly copy', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const webhook = newId('whk')
    const event = newId('evt')
    const original = newId('dlv')
    const replay = newId('dlv')
    const rolledBack = newId('dlv')
    const payload = JSON.stringify({ value: 'private synthetic webhook content' })
    const createdAt = '2024-02-13T04:05:06Z'
    await database.withTenant(tenantId, tx => tx.query(`INSERT INTO core.webhooks (id, tenant_id, name, url, events)
      VALUES ($1,$2,'Fixture','https://fixture.example.test',ARRAY['fixture.created'])`, [webhook, tenantId]))
    const insert = (tx: SqlExecutor, id: string, time: string, from?: string) => tx.query(`
      INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, created_at, replay_of)
      VALUES ($1,$2,$3,$4,'fixture.created',$5,$6,$7,$8)
    `, [id, tenantId, webhook, event, 'a'.repeat(64), payload, time, from ?? null])
    await database.withTenant(tenantId, tx => insert(tx, original, createdAt))
    const directory = await mkdtemp(join(tmpdir(), 'wf-webhook-shadow-'))
    const file = join(directory, 'connection')
    const command = (name: string, ...args: string[]) => runInstallationCli(['partitions', name, '--database-url-file', file, ...args])
    const prepare = () => command('prepare-webhooks')
    const output = async (name: string, ...args: string[]) => {
      const result = await command(name, ...args)
      expect(result.code, result.stderr).toBe(0)
      expect(result.stdout + result.stderr).not.toContain(payload)
      return JSON.parse(result.stdout) as unknown
    }
    try {
      await writeFile(file, url, { mode: 0o600 })
      const prepared = await prepare()
      expect(prepared.code, prepared.stderr).toBe(0)
      expect(prepared.stdout + prepared.stderr).not.toContain(payload)
      expect(JSON.parse(prepared.stdout)).toEqual({ prepared: true, state: 'prepared' })
      expect(JSON.parse((await prepare()).stdout)).toEqual({ prepared: false, state: 'prepared' })
      expect(await pool.query('SELECT id FROM core.webhook_deliveries_next')).toEqual([])
      const [indexes] = await pool.query(`
        SELECT array_agg(regexp_replace(pg_get_indexdef(indexrelid), '^.* USING ', ''))
          FILTER (WHERE indrelid = 'core.webhook_deliveries'::regclass) AS source,
          array_agg(regexp_replace(pg_get_indexdef(indexrelid), '^.* USING ', ''))
          FILTER (WHERE indrelid = 'core.webhook_deliveries_next'::regclass) AS shadow
        FROM pg_index WHERE NOT indisunique AND indrelid IN ('core.webhook_deliveries'::regclass, 'core.webhook_deliveries_next'::regclass)
      `)
      expect((indexes?.shadow as string[]).toSorted()).toEqual((indexes?.source as string[]).toSorted())
      expect(await pool.query(`SELECT count(*)::int AS count FROM pg_constraint
        WHERE conrelid = 'core.webhook_deliveries_next'::regclass AND contype = 'f' AND convalidated
          AND confrelid = 'core.webhooks'::regclass`)).toEqual([{ count: 1 }])
      for (const table of ['webhook_deliveries_next', 'webhook_deliveries_next_2024_02', 'webhook_deliveries_next_other']) {
        await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.' + table)))
          .rejects.toMatchObject({ code: '42501' })
      }
      await database.withTenant(tenantId, tx => insert(tx, replay, new Date().toISOString(), original))
      await expect(database.withTenant(tenantId, async tx => {
        await insert(tx, rolledBack, createdAt, original)
        throw new Error('Cancel the delivery')
      })).rejects.toThrow('Cancel the delivery')
      const copy = () => pool.query(`
        SELECT shadow.id, to_jsonb(shadow) = to_jsonb(active) AS equal, child.relname AS partition
        FROM core.webhook_deliveries_next shadow JOIN core.webhook_deliveries active USING (id, created_at)
        JOIN pg_catalog.pg_class child ON child.oid = shadow.tableoid
        WHERE active.tenant_id = $1 AND shadow.tenant_id = $1
      `, [tenantId])
      expect(await copy()).toMatchObject([{ id: replay, equal: true }])
      await database.withTenant(tenantId, tx => tx.query(`UPDATE core.webhook_deliveries
        SET status = 'succeeded', attempt_count = 1, prepared_payload = $3, next_attempt_at = NULL
        WHERE tenant_id = $1 AND id = $2`, [tenantId, replay, payload]))
      await database.withPlatform('migrations', tx => tx.query(`UPDATE core.webhook_deliveries SET created_at = $3
        WHERE tenant_id = $1 AND id = $2`, [tenantId, replay, createdAt]))
      expect(await copy()).toEqual([{ id: replay, equal: true, partition: 'webhook_deliveries_next_2024_02' }])
      expect(await pool.query('SELECT id FROM core.webhook_deliveries_next WHERE tenant_id = $1', [tenantId])).toEqual([{ id: replay }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2', [tenantId, replay]))
      expect(await pool.query('SELECT id FROM core.webhook_deliveries_next WHERE tenant_id = $1', [tenantId])).toEqual([])
      const matches = { missing: '0', unexpected: '0', different: '0' }
      expect(await output('verify-webhooks')).toEqual({ copyComplete: false, deliveries: { ...matches, missing: '1' },
        identities: matches, defaultPartitionRows: '0', ready: false })
      expect(await output('copy-webhooks', '--limit', '1')).toEqual({ copied: 1, complete: false })
      await database.withTenant(tenantId, tx => tx.query(`UPDATE core.webhook_deliveries
        SET status = 'succeeded', attempt_count = 1, prepared_payload = $3, next_attempt_at = NULL
        WHERE tenant_id = $1 AND id = $2`, [tenantId, original, payload]))
      expect(await output('copy-webhooks')).toEqual({ copied: 0, complete: true })
      expect(await copy()).toEqual([{ id: original, equal: true, partition: 'webhook_deliveries_next_2024_02' }])
      expect(await output('verify-webhooks')).toEqual({ copyComplete: true, deliveries: matches,
        identities: matches, defaultPartitionRows: '0', ready: true })
      await database.withTenant(tenantId, tx => tx.query(`INSERT INTO core.webhook_delivery_attempts
        (tenant_id, delivery_id, attempt, outcome, status_code, elapsed_ms, started_at)
        VALUES ($1,$2,1,'succeeded',200,1,now())`, [tenantId, original]))
      expect(await output('validate-webhook-references')).toEqual({ validated: 2, ready: true })
      expect(await output('validate-webhook-references')).toEqual({ validated: 2, ready: true })
      expect(await pool.query(`
        SELECT c.relname AS table, checked.convalidated AS validated FROM pg_catalog.pg_constraint checked
        JOIN pg_catalog.pg_class c ON c.oid = checked.conrelid
        WHERE checked.confrelid = 'core.webhook_delivery_keys'::regclass ORDER BY c.relname
      `)).toEqual([{ table: 'webhook_delivery_attempts', validated: true }, { table: 'webhook_delivery_keys', validated: true }])
      await expect(pool.query('DELETE FROM core.webhook_delivery_keys WHERE tenant_id = $1 AND id = $2', [tenantId, original]))
        .rejects.toMatchObject({ code: '23503', constraint_name: 'webhook_attempts_delivery_key_fkey' })
      await expect(pool.query('UPDATE core.webhook_delivery_keys SET replay_of = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, original, newId('dlv')]))
        .rejects.toMatchObject({ code: '23503', constraint_name: 'webhook_delivery_keys_replay_fkey' })
      await pool.query("UPDATE core.webhook_deliveries_next SET prepared_payload = '{\"changed\":true}' WHERE id = $1", [original])
      expect(await output('verify-webhooks')).toMatchObject({ deliveries: { ...matches, different: '1' }, ready: false })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('switches webhook deliveries with retries and stable references across a month change', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const webhook = newId('whk')
    const event = newId('evt')
    const original = newId('dlv')
    const replay = newId('dlv')
    const createdAt = '2024-02-13T04:05:06Z'
    const hash = 'a'.repeat(64)
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.webhooks (id, tenant_id, name, url, events)
        VALUES ($1,$2,'Fixture','https://fixture.example.test',ARRAY['fixture.created'])`, [webhook, tenantId])
      await tx.query(`INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, created_at)
        VALUES ($1,$2,$3,$4,'fixture.created',$5,'{}',$6)`, [original, tenantId, webhook, event, hash, createdAt])
      await tx.query(`INSERT INTO core.webhook_delivery_attempts (tenant_id, delivery_id, attempt, outcome, status_code, elapsed_ms, started_at)
        VALUES ($1,$2,1,'http_error',503,1,now())`, [tenantId, original])
    })
    const directory = await mkdtemp(join(tmpdir(), 'wf-webhook-cutover-'))
    const file = join(directory, 'connection')
    const command = (name: string) => runInstallationCli(['partitions', name, '--database-url-file', file])
    const ok = async (name: string) => {
      const result = await command(name)
      expect(result.code, result.stderr).toBe(0)
      return JSON.parse(result.stdout) as unknown
    }
    const active = () => pool.query("SELECT relkind FROM pg_class WHERE oid = 'core.webhook_deliveries'::regclass")
    try {
      await writeFile(file, url, { mode: 0o600 })
      await ok('prepare-webhooks')
      await ok('copy-webhooks')
      expect((await command('cutover-webhooks')).code).not.toBe(0)
      expect(await active()).toEqual([{ relkind: 'r' }])
      await ok('validate-webhook-references')
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.webhook_deliveries IN ROW EXCLUSIVE MODE')
        expect((await command('cutover-webhooks')).code).not.toBe(0)
      })
      expect(await active()).toEqual([{ relkind: 'r' }])
      expect(await ok('cutover-webhooks')).toEqual({ switched: true })
      expect(await active()).toEqual([{ relkind: 'p' }])
      expect(await ok('cutover-webhooks')).toEqual({ switched: false })
      await database.withTenant(tenantId, async tx => {
        await tx.query(`SELECT core.write_webhook_delivery_plan($1,$2,$3,$4,'fixture.created',NULL,$5,'{}')`,
          [newId('dlv'), tenantId, webhook, event, hash])
        await tx.query(`INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, replay_of)
          VALUES ($1,$2,$3,$4,'fixture.created',$5,'{}',$6)`, [replay, tenantId, webhook, event, hash, original])
        await tx.query(`UPDATE core.webhook_deliveries SET attempt_count = 1, status = 'failed' WHERE tenant_id = $1 AND id = $2`, [tenantId, original])
      })
      await database.withPlatform('migrations', tx => tx.query(`UPDATE core.webhook_deliveries SET created_at = clock_timestamp()
        WHERE tenant_id = $1 AND id = $2`, [tenantId, original]))
      expect(await pool.query('SELECT delivery_id FROM core.webhook_delivery_attempts WHERE tenant_id = $1', [tenantId])).toEqual([{ delivery_id: original }])
      expect(await pool.query('SELECT replay_of FROM core.webhook_delivery_keys WHERE tenant_id = $1 AND id = $2', [tenantId, replay]))
        .toEqual([{ replay_of: original }])
      expect(await pool.query(`
        SELECT count(*)::int AS count FROM core.webhook_deliveries active
        JOIN core.webhook_deliveries_previous previous USING (id) WHERE to_jsonb(active) = to_jsonb(previous)
      `)).toEqual([{ count: 2 }])
      expect(await pool.query(`SELECT has_column_privilege('wrongform_app', 'core.webhook_deliveries_previous', 'status', 'UPDATE') AS writable`))
        .toEqual([{ writable: false }])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.webhook_deliveries_previous')))
        .rejects.toMatchObject({ code: '42501' })
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2', [tenantId, replay]))
      expect(await pool.query('SELECT id FROM core.webhook_deliveries_previous WHERE id = $1', [replay])).toEqual([])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
