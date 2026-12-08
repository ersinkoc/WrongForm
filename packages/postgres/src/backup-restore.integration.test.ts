import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PGDUMP_TESTS === '1')(
  'restores an intact archive into an empty database and preserves application grants', { timeout: 60_000 }, async () => {
    await withTestDatabase(async ({ pool: source, url: sourceUrl, connection }) => {
      await runCoreMigrations(source)
      const { tenantId, formId } = await seedRealtimeForm(source, Buffer.alloc(32, 219))
      const work = await mkdtemp(join(tmpdir(), 'wf-backup-restore-test-'))
      try {
        const sourceFile = join(work, 'source-url')
        const targetFile = join(work, 'target-url')
        const archive = join(work, 'snapshot')
        await writeFile(sourceFile, sourceUrl, { mode: 0o600 })
        const created = await runInstallationCli(['backup', 'create', '--database-url-file', sourceFile, '--output', archive])
        expect(created.code, created.stderr).toBe(0)
        const restore = () => runInstallationCli(['backup', 'restore', '--database-url-file', targetFile, '--input', archive])
        await withTestDatabase(async ({ pool: target, url }) => {
          await writeFile(targetFile, url, { mode: 0o600 })
          await target.query('CREATE TABLE public.existing_document (title text)')
          await target.query("INSERT INTO public.existing_document VALUES ('preserve me')")
          const occupied = await restore()
          expect(occupied.code).not.toBe(0)
          expect(occupied.stderr).toContain('backup.target_not_empty')
          expect(await target.query('SELECT title FROM public.existing_document')).toEqual([{ title: 'preserve me' }])
        })
        await withTestDatabase(async ({ pool: target, url }) => {
          await writeFile(targetFile, url, { mode: 0o600 })
          const snapshot = join(archive, 'database.dump')
          const archiveBytes = await readFile(snapshot)
          await writeFile(snapshot, Buffer.concat([archiveBytes, Buffer.from('unexpected content')]))
          const damaged = await restore()
          expect(damaged.code).not.toBe(0)
          expect(damaged.stderr).toContain('backup.dump_checksum')
          await writeFile(snapshot, archiveBytes)
          const manifest = join(archive, 'manifest.jsonl')
          const manifestBytes = await readFile(manifest)
          await writeFile(manifest, '{"kind":"backup","version":2}\n')
          const invalid = await restore()
          expect(invalid.code).not.toBe(0)
          expect(invalid.stderr).toContain('backup.manifest_invalid')
          await writeFile(manifest, manifestBytes)
          await target.transaction(async tx => {
            await tx.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:backup-restore', 0))")
            const busy = await restore()
            expect(busy.code).not.toBe(0)
            expect(busy.stderr).toContain('backup.restore_busy')
          })
          expect(await target.query("SELECT to_regnamespace('core') AS schema")).toEqual([{ schema: null }])
          const restored = await restore()
          expect(restored.code, restored.stderr).toBe(0)
          expect(restored.stdout.includes(url)).toBe(false)
          expect(JSON.parse(restored.stdout)).toMatchObject({
            totals: { tenants: '1', forms: '1' },
            archive: { sha256: createHash('sha256').update(archiveBytes).digest('hex') },
          })
          expect(await target.query('SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ id: formId }])
          expect(await target.query(`
            SELECT has_table_privilege('wrongform_app', 'core.forms', 'SELECT') AS permitted,
              (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'core.forms'::regclass) AS isolated
          `)).toEqual([{ permitted: true, isolated: true }])
          expect(await target.query('SELECT count(*)::text AS count FROM core.schema_migrations'))
            .toEqual(await source.query('SELECT count(*)::text AS count FROM core.schema_migrations'))
        })
        const role = connection.identifier(newId('usr').toLowerCase())
        const archiveWithMissingOwner = join(work, 'snapshot-with-missing-owner')
        await connection`CREATE ROLE ${role}`
        try {
          await connection`CREATE TABLE public.restore_rollback_probe (title text)`
          await connection`ALTER TABLE public.restore_rollback_probe OWNER TO ${role}`
          const createdAgain = await runInstallationCli(['backup', 'create', '--database-url-file', sourceFile, '--output', archiveWithMissingOwner])
          expect(createdAgain.code, createdAgain.stderr).toBe(0)
        } finally {
          await connection`DROP TABLE IF EXISTS public.restore_rollback_probe`
          await connection`DROP ROLE ${role}`
        }
        await withTestDatabase(async ({ pool: target, url }) => {
          await writeFile(targetFile, url, { mode: 0o600 })
          const failed = await runInstallationCli(['backup', 'restore', '--database-url-file', targetFile, '--input', archiveWithMissingOwner])
          expect(failed.code).not.toBe(0)
          expect(failed.stderr).toContain('backup.restore_failed')
          expect(await target.query("SELECT to_regnamespace('core') AS schema, to_regclass('public.restore_rollback_probe') AS probe"))
            .toEqual([{ schema: null, probe: null }])
        })
      } finally { await rm(work, { recursive: true, force: true }) }
    })
  })
