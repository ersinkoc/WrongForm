import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { appendAudit, newId, runCoreMigrations } from '@wrongform/kernel'
import { maintainMonthlyPartitions } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records audit identities transactionally without changing the audit chain or deduplication', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations'])
    const tenantId = newId('tnt')
    const sourceEventId = newId('evt')
    const occurredAt = '2024-01-02T03:04:05.000Z'
    const record = {
      tenantId, sourceEventId, occurredAt, actor: { type: 'system', id: null }, subject: { type: 'tenant', id: tenantId },
      action: 'fixture.audit', data: {},
    }
    await database.withTenant(tenantId, tx => appendAudit(tx, record))
    await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: '2025-01-01T00:00:00Z' }))
    await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null, sourceEventId: newId('evt') }))
    await expect(database.withTenant(tenantId, async tx => {
      await appendAudit(tx, { ...record, sourceEventId: newId('evt') })
      throw new Error('Cancel the audit transaction')
    })).rejects.toThrow('Cancel the audit transaction')
    expect(await pool.query(`
      SELECT a.tenant_id AS "tenantId", a.seq::int, a.occurred_at AS "occurredAt",
        k.id = a.id AS matched, c.hash IS NOT NULL AS chained
      FROM core.audit_log a
      LEFT JOIN core.audit_log_event_keys k ON k.id = a.id AND k.tenant_id IS NOT DISTINCT FROM a.tenant_id
        AND k.occurred_at = a.occurred_at AND k.seq = a.seq AND k.source_event_id = a.source_event_id
      LEFT JOIN core.audit_chain c ON c.tenant_key = COALESCE(a.tenant_id, '') AND c.seq = a.seq
      WHERE a.action = 'fixture.audit' ORDER BY a.tenant_id NULLS FIRST
    `)).toEqual([
      { tenantId: null, seq: 1, occurredAt: new Date(occurredAt), matched: true, chained: true },
      { tenantId, seq: 1, occurredAt: new Date(occurredAt), matched: true, chained: true },
    ])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.audit_log_event_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at) VALUES ('direct', $1, 2, now())
    `, [tenantId]))).rejects.toMatchObject({ code: '42501' })
    await expect(pool.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at) VALUES ('platform-duplicate', null, 1, now())
    `)).rejects.toMatchObject({ code: '23505', constraint_name: 'audit_log_event_keys_tenant_id_seq_key' })
    await expect(pool.query(`
      INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at, source_event_id)
      VALUES ('source-duplicate', null, 2, now(), $1)
    `, [sourceEventId])).rejects.toMatchObject({ code: '23505', constraint_name: 'audit_log_event_keys_source_event_id_key' })
    expect(await pool.query('SELECT count(*)::int AS count FROM core.audit_log_event_keys')).toEqual([{ count: 2 }])
    expect(await pool.query('SELECT core.audit_chain_first_problem($1) AS problem', [tenantId])).toEqual([{ problem: null }])
  })
})


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills historical audit identities without rewriting audit rows or the chain', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations'])
    const tenantId = newId('tnt')
    const eventId = newId('evt')
    await database.withPlatform('migrations', async tx => {
      await tx.query('ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_event_identity')
      await tx.query(`
        INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type, source_event_id)
        VALUES ('archive-a', $1, 1, TIMESTAMPTZ '2022-01-02T03:04:05Z', '{}', 'fixture.archive', 'fixture', null),
          ('archive-b', null, 1, TIMESTAMPTZ '2022-01-03T03:04:05Z', '{}', 'fixture.archive', 'fixture', $2),
          ('archive-c', $1, 2, TIMESTAMPTZ '2022-01-04T03:04:05Z', '{}', 'fixture.archive', 'fixture', null)
      `, [tenantId, eventId])
      await tx.query('ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_event_identity')
      await tx.query(`
        INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at)
        VALUES ('archive-c', $1, 2, TIMESTAMPTZ '2001-01-01T00:00:00Z')
      `, [tenantId])
    })
    const audits = () => pool.query("SELECT id, xmin::text AS revision FROM core.audit_log WHERE action = 'fixture.archive' ORDER BY id")
    const chain = () => pool.query('SELECT tenant_key, seq, previous_hash, hash, xmin::text AS revision FROM core.audit_chain ORDER BY tenant_key, seq')
    const keys = () => pool.query(`
      SELECT id, tenant_id AS "tenantId", source_event_id AS "sourceEventId"
      FROM core.audit_log_event_keys WHERE id LIKE 'archive-%' ORDER BY id
    `)
    const originalAudits = await audits()
    const originalChain = await chain()
    const directory = await mkdtemp(join(tmpdir(), 'wf-audit-key-backfill-'))
    const file = join(directory, 'connection')
    const command = (...options: string[]) => runInstallationCli(['partitions', 'backfill-audit-keys', '--database-url-file', file, ...options])
    try {
      await writeFile(file, url, { mode: 0o600 })
      const first = await command('--limit', '1')
      expect(first.code, first.stderr).toBe(0)
      expect(JSON.parse(first.stdout)).toEqual({ inspected: 1, inserted: 1, next: 'archive-a' })
      expect(JSON.parse((await command('--limit', '1')).stdout)).toEqual({ inspected: 1, inserted: 0, next: 'archive-a' })
      const conflict = await command('--after', 'archive-a')
      expect(conflict.code).not.toBe(0)
      expect(conflict.stderr).toContain('partition.audit_key_conflict')
      expect(conflict.stderr).not.toContain('archive-c')
      expect((await keys()).map(row => row.id)).toEqual(['archive-a', 'archive-c'])
      const platform = await command('--after', 'archive-a', '--limit', '1')
      expect(platform.code, platform.stderr).toBe(0)
      expect(JSON.parse(platform.stdout)).toEqual({ inspected: 1, inserted: 1, next: 'archive-b' })
      expect(await keys()).toEqual([
        { id: 'archive-a', tenantId, sourceEventId: null },
        { id: 'archive-b', tenantId: null, sourceEventId: eventId },
        { id: 'archive-c', tenantId, sourceEventId: null },
      ])
      expect(await audits()).toEqual(originalAudits)
      expect(await chain()).toEqual(originalChain)
      expect((await command('--limit', '501')).code).not.toBe(0)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prepares an append-only audit shadow without writing the chain twice', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations'])
    const tenantId = newId('tnt')
    const record = {
      tenantId, occurredAt: '2024-01-02T03:04:05.000Z', actor: { type: 'system', id: null },
      subject: { type: 'tenant', id: tenantId }, action: 'fixture.shadow', data: {},
    }
    await database.withTenant(tenantId, tx => appendAudit(tx, record))
    const directory = await mkdtemp(join(tmpdir(), 'wf-audit-shadow-'))
    const file = join(directory, 'connection')
    const prepare = () => runInstallationCli(['partitions', 'prepare-audit', '--database-url-file', file])
    const copies = () => pool.query(`
      SELECT a.tenant_id AS "tenantId", a.seq::int, p.relname AS partition, k.id = a.id AS matched
      FROM core.audit_log_next a JOIN pg_catalog.pg_class p ON p.oid = a.tableoid
      JOIN core.audit_log_event_keys k ON k.id = a.id AND k.seq = a.seq ORDER BY a.tenant_id NULLS FIRST, a.seq
    `)
    try {
      await writeFile(file, url, { mode: 0o600 })
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.audit_log IN ROW EXCLUSIVE MODE')
        expect((await prepare()).code).not.toBe(0)
      })
      expect(await pool.query("SELECT pg_catalog.to_regclass('core.audit_log_next')::text AS shadow")).toEqual([{ shadow: null }])
      const created = await prepare()
      expect(created.code, created.stderr).toBe(0)
      expect(JSON.parse(created.stdout)).toEqual({ prepared: true, state: 'prepared' })
      expect(JSON.parse((await prepare()).stdout)).toEqual({ prepared: false, state: 'prepared' })
      expect(await copies()).toEqual([])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.audit_log_next')))
        .rejects.toMatchObject({ code: '42501' })
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.audit_log_next_2024_01')))
        .rejects.toMatchObject({ code: '42501' })
      await database.withTenant(tenantId, tx => appendAudit(tx, record))
      await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null }))
      await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: '2020-01-02T03:04:05.000Z' }))
      await expect(database.withTenant(tenantId, async tx => {
        await appendAudit(tx, record)
        throw new Error('Cancel the audit')
      })).rejects.toThrow('Cancel the audit')
      expect(await copies()).toEqual([
        { tenantId: null, seq: 1, partition: 'audit_log_next_2024_01', matched: true },
        { tenantId, seq: 2, partition: 'audit_log_next_2024_01', matched: true },
        { tenantId, seq: 3, partition: 'audit_log_next_other', matched: true },
      ])
      expect(await pool.query('SELECT count(*)::int AS count FROM core.audit_chain')).toEqual([{ count: 4 }])
      expect(await pool.query('SELECT core.audit_chain_first_problem($1) AS problem', [tenantId])).toEqual([{ problem: null }])
      await expect(database.withPlatform('migrations', tx => tx.query("UPDATE core.audit_log_next SET action = 'fixture.changed'")))
        .rejects.toMatchObject({ code: '55000' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('resumes historical audit copying and verifies rows, identities and both audit chains', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations'])
    const tenantId = newId('tnt')
    const privateValue = 'Private synthetic audit details'
    const record = {
      tenantId, occurredAt: '2024-01-02T03:04:05.000Z', actor: { type: 'system', id: null },
      subject: { type: 'tenant', id: tenantId }, action: 'fixture.copy', data: { details: privateValue },
    }
    await database.withTenant(tenantId, tx => appendAudit(tx, record))
    await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null }))
    const chain = () => pool.query('SELECT tenant_id, seq, previous_hash, hash FROM core.audit_chain ORDER BY tenant_id NULLS FIRST, seq')
    const oldChain = await chain()
    const directory = await mkdtemp(join(tmpdir(), 'wf-audit-copy-'))
    const file = join(directory, 'connection')
    const command = (name: string, ...args: string[]) => runInstallationCli(['partitions', name, '--database-url-file', file, ...args])
    const output = async (name: string, ...args: string[]) => {
      const result = await command(name, ...args)
      expect(result.code, result.stderr).toBe(0)
      expect(result.stdout + result.stderr).not.toContain(privateValue)
      return JSON.parse(result.stdout) as unknown
    }
    const matches = { missing: '0', unexpected: '0', different: '0' }
    try {
      await writeFile(file, url, { mode: 0o600 })
      await output('prepare-audit')
      expect(await output('verify-audit')).toEqual({ copyComplete: false, audits: { ...matches, missing: '2' },
        identities: matches, chainProblems: '0', defaultPartitionRows: '0', ready: false })
      expect(await output('copy-audit', '--limit', '1')).toEqual({ copied: 1, complete: false })
      expect(await output('copy-audit', '--limit', '1')).toEqual({ copied: 1, complete: false })
      expect(await output('copy-audit', '--limit', '1')).toEqual({ copied: 0, complete: true })
      expect(await output('copy-audit')).toEqual({ copied: 0, complete: true })
      expect(await chain()).toEqual(oldChain)
      expect(await output('verify-audit')).toEqual({ copyComplete: true, audits: matches, identities: matches,
        chainProblems: '0', defaultPartitionRows: '0', ready: true })
      await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: '2020-01-02T03:04:05.000Z' }))
      expect(await output('verify-audit')).toMatchObject({ audits: matches, identities: matches, chainProblems: '0', defaultPartitionRows: '1', ready: false })
      await database.withPlatform('migrations', async tx => {
        await tx.query('ALTER TABLE core.audit_chain DISABLE TRIGGER audit_chain_append_only')
        await tx.query('UPDATE core.audit_chain SET previous_hash = $1 WHERE tenant_id IS NULL', ['0'.repeat(64)])
        await tx.query('ALTER TABLE core.audit_chain ENABLE TRIGGER audit_chain_append_only')
      })
      expect(await output('verify-audit')).toMatchObject({ chainProblems: '1', ready: false })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('switches audit tables atomically with intact proof output and guarded child partitions', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['migrations', 'jobs'])
    const tenantId = newId('tnt')
    const record = {
      tenantId, occurredAt: '2024-01-02T08:34:05.123456+05:30', actor: { type: 'system', id: null },
      subject: { type: 'tenant', id: tenantId }, action: 'fixture.cutover', data: { note: 'Geçiş tamamlandı\nİkinci satır\tKontrol edildi' },
      sourceEventId: newId('evt'),
    }
    await database.withTenant(tenantId, tx => appendAudit(tx, record))
    await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null, sourceEventId: newId('evt') }))
    const stem = await mkdtemp(join(tmpdir(), 'wf-audit-cutover-'))
    const databaseFile = join(stem, 'connection')
    const proofFile = join(stem, 'proof.jsonl')
    const partition = (name: string) => runInstallationCli(['partitions', name, '--database-url-file', databaseFile])
    const proof = async (tenant: string) => {
      const exported = await runInstallationCli(['audit', 'export', '--database-url-file', databaseFile, '--tenant', tenant])
      expect(exported.code, exported.stderr).toBe(0)
      return exported.stdout
    }
    const active = () => pool.query("SELECT relkind FROM pg_class WHERE oid = 'core.audit_log'::regclass")
    try {
      await writeFile(databaseFile, url, { mode: 0o600 })
      expect((await partition('prepare-audit')).code).toBe(0)
      expect((await partition('cutover-audit')).code).not.toBe(0)
      expect(await active()).toEqual([{ relkind: 'r' }])
      expect((await partition('copy-audit')).code).toBe(0)
      const before = await proof(tenantId)
      const lines = before.trimEnd().split('\n')
      expect(lines).toHaveLength(2)
      const entry = v.object({ payload: v.string() }).parse(JSON.parse(lines[1] ?? ''))
      const payload = v.array(v.unknown()).parse(JSON.parse(entry.payload))
      expect(payload[3]).toBe('1704164645.123456')
      expect(payload[8]).toEqual(record.data)
      const platformBefore = await proof('platform')
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.audit_log IN ROW EXCLUSIVE MODE')
        expect((await partition('cutover-audit')).code).not.toBe(0)
      })
      expect(await active()).toEqual([{ relkind: 'r' }])
      const switched = await partition('cutover-audit')
      expect(switched.code, switched.stderr).toBe(0)
      expect(JSON.parse(switched.stdout)).toEqual({ switched: true })
      expect(await active()).toEqual([{ relkind: 'p' }])
      expect(JSON.parse((await partition('cutover-audit')).stdout)).toEqual({ switched: false })
      expect(await pool.query('SELECT core.audit_chain_first_problem($1) AS problem', [tenantId])).toEqual([{ problem: null }])
      expect(await proof(tenantId)).toBe(before)
      expect(await proof('platform')).toBe(platformBefore)
      await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: new Date().toISOString() }))
      await database.withTenant(tenantId, tx => appendAudit(tx, { ...record, occurredAt: new Date().toISOString(), sourceEventId: newId('evt') }))
      await database.withPlatform('migrations', tx => appendAudit(tx, { ...record, tenantId: null, sourceEventId: newId('evt') }))
      expect(await pool.query('SELECT count(*)::int AS count FROM core.audit_chain')).toEqual([{ count: 4 }])
      expect(await pool.query(`
        SELECT count(*)::int AS count FROM core.audit_log active JOIN core.audit_log_previous previous USING (id)
        WHERE to_jsonb(active) = to_jsonb(previous)
      `)).toEqual([{ count: 4 }])
      expect(await database.withTenant(tenantId, tx => tx.query('SELECT core.audit_chain_first_problem($1) AS problem', [tenantId])))
        .toEqual([{ problem: null }])
      expect(await database.withTenant(tenantId, tx => tx.query('SELECT core.audit_chain_first_problem($1, 2, 2) AS problem', [tenantId])))
        .toEqual([{ problem: null }])
      await expect(database.withTenant(tenantId, tx => tx.query(`
        INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type)
        SELECT id, tenant_id, 10, clock_timestamp(), actor, action, subject_type
        FROM core.audit_log WHERE tenant_id = $1 AND seq = 1
      `, [tenantId]))).rejects.toMatchObject({ code: '23505', constraint_name: 'audit_log_event_keys_pkey' })
      await writeFile(proofFile, await proof(tenantId), { mode: 0o600 })
      const verified = await runInstallationCli(['audit', 'verify', proofFile])
      expect(verified.code, verified.stderr).toBe(0)
      expect(JSON.parse(verified.stdout)).toMatchObject({ count: '2' })
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.audit_log_previous'))).rejects.toMatchObject({ code: '42501' })
      await expect(pool.query("UPDATE core.audit_log_next_2024_01 SET action = 'fixture.invalid'")).rejects.toMatchObject({ code: '55000' })
      await expect(pool.query('TRUNCATE core.audit_log_next_2024_01')).rejects.toMatchObject({ code: '55000' })
      const [future] = await pool.query(`SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + interval '3 months', 'YYYY_MM') AS suffix`)
      const suffix = future?.suffix
      if (typeof suffix !== 'string' || !/^\d{4}_\d{2}$/u.test(suffix)) throw new Error('Missing fixture UTC month')
      await pool.query(`ALTER TABLE core.audit_log DETACH PARTITION core.audit_log_next_${suffix}`)
      expect(await maintainMonthlyPartitions(database, new AbortController().signal, name => {
        throw new Error('Could not maintain fixture partitions: ' + name)
      })).toBe(1)
      await expect(pool.query(`TRUNCATE core.audit_log_${suffix}`)).rejects.toMatchObject({ code: '55000' })
    } finally { await rm(stem, { recursive: true, force: true }) }
  })
})
