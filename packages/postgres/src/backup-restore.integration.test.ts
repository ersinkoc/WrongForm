import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendAudit, createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { createDocumentReadRoutes, createDraftRoutes, createFormRoutes, createHttpApp, createLocalStorage, createSessionAuthenticator, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

async function seedPrivateDocument(pool: DatabasePool, tenantId: string, formId: string, roleId: string, root: string) {
  const [version, submission, template, document, file] = [newId('fv'), newId('sub'), newId('dt'), newId('doc'), newId('fil')]
  const bytes = Buffer.from('%PDF-1.7\nSynthetic backup fixture\n%%EOF\n')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const storageKey = `t/${tenantId}/2026/12/${file}`
  await createLocalStorage(root).put(storageKey, new Response(bytes).body ?? expect.unreachable(), { size: bytes.length, mime: 'application/pdf' })
  await pool.transaction(async tx => {
    await tx.query(`UPDATE core.roles SET permissions = permissions || ARRAY['submissions:read','documents:read']
      WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
    await tx.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      SELECT $3, tenant_id, id, 1, draft_schema, 'fixture', '{}', 0, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, version])
    await tx.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submission, tenantId, formId, version])
    await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
      VALUES ($1,$2,$3,'Backup fixture','auto',1)`, [template, tenantId, formId])
    await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
      VALUES ($1,$2,1,'{}')`, [tenantId, template])
    await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
      VALUES ($1,$2,'local',$3,'archived.pdf','application/pdf',$4,$5,'clean','document',$6)`, [file, tenantId, storageKey, bytes.length, sha256, document])
    await tx.query(`INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code)
      VALUES ($1,$2,$3,$4,1,$5,$6,$7)`, [document, tenantId, submission, template, file, sha256, document.slice(-10)])
  })
  return { document, file, storageKey, bytes, sha256 }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PGDUMP_TESTS === '1')(
  'restores an intact archive into an empty database and preserves application grants', { timeout: 60_000 }, async () => {
    await withTestDatabase(async ({ pool: source, url: sourceUrl, connection }) => {
      await runCoreMigrations(source)
      const masterKey = Buffer.alloc(32, 219)
      const { tenantId, formId, roleId, cookie } = await seedRealtimeForm(source, masterKey)
      const work = await mkdtemp(join(tmpdir(), 'wf-backup-restore-test-'))
      try {
        const sourceFile = join(work, 'source-url')
        const targetFile = join(work, 'target-url')
        const archive = join(work, 'snapshot with spaces')
        const sourceStorage = join(work, 'original-objects')
        const objectBackup = join(work, 'object-backup')
        const restoredStorage = join(work, 'restored-objects')
        const pdf = await seedPrivateDocument(source, tenantId, formId, roleId, sourceStorage)
        await writeFile(sourceFile, sourceUrl, { mode: 0o600 })
        const created = await runInstallationCli(['backup', 'create', '--database-url-file', sourceFile, '--output', archive])
        expect(created.code, created.stderr).toBe(0)
        await cp(sourceStorage, objectBackup, { recursive: true })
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
          expect(manifestBytes.toString('utf8').trimEnd().split('\n').slice(1).map(line => JSON.parse(line) as unknown)).toEqual([
            { kind: 'object', id: pdf.file, tenantId, adapter: 'local', storageKey: pdf.storageKey,
              size: String(pdf.bytes.length), sha256: pdf.sha256, status: 'clean' },
          ])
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
            totals: { tenants: '1', forms: '1', submissions: '1', files: '1' },
            archive: { sha256: createHash('sha256').update(archiveBytes).digest('hex') },
          })
          expect(await target.query('SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ id: formId }])
          expect(await target.query(`
            SELECT has_table_privilege('wrongform_app', 'core.forms', 'SELECT') AS permitted,
              (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'core.forms'::regclass) AS isolated
          `)).toEqual([{ permitted: true, isolated: true }])
          expect(await target.query('SELECT count(*)::text AS count FROM core.schema_migrations'))
            .toEqual(await source.query('SELECT count(*)::text AS count FROM core.schema_migrations'))
          const database = identityDatabase(target, ['outbox'])
          const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
          const authorization = kernel.authorization ?? expect.unreachable('Expected restored authorization')
          const sessions = createIdentitySessions(database, { masterKey })
          const app = createHttpApp({
            version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
            security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions: authorization.resolvePermissions }) },
            rateLimiter: createRateLimiter(database, { secret: masterKey }),
            routes: [...createFormRoutes(kernel), ...createDraftRoutes(kernel), ...createDocumentReadRoutes({
              kernel, masterKey, publicUrl: 'http://127.0.0.1', storage: { name: 'local', driver: createLocalStorage(restoredStorage) },
            })],
          })
          const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
          try {
            const origin = 'http://127.0.0.1:' + (server.address?.port ?? expect.unreachable('Expected restored API listener'))
            const read = (path: string, credential?: string) => fetch(origin + '/api/v1/' + path,
              credential ? { headers: { cookie: credential } } : {})
            expect((await read('forms')).status).toBe(401)
            const listing = await read('forms', cookie)
            expect(listing.status, await listing.clone().text()).toBe(200)
            expect(await listing.json()).toMatchObject({ items: [expect.objectContaining({ id: formId })] })
            const draft = await read('forms/' + formId + '/draft', cookie)
            expect(draft.status, await draft.clone().text()).toBe(200)
            const document = `documents/${pdf.document}/content`
            const missing = await read(document, cookie)
            expect(missing.status).toBe(404)
            expect(await missing.json()).toMatchObject({ code: 'file.not_found' })
            await cp(objectBackup, restoredStorage, { recursive: true })
            expect((await read(document)).status).toBe(401)
            const restoredPdf = await read(document, cookie)
            expect(restoredPdf.status).toBe(200)
            expect(restoredPdf.headers.get('content-type')).toBe('application/pdf')
            expect(restoredPdf.headers.get('etag')).toBe(`"${pdf.sha256}"`)
            expect(restoredPdf.headers.get('cache-control')).toBe('private, no-store')
            expect(Buffer.from(await restoredPdf.arrayBuffer())).toEqual(pdf.bytes)
          } finally { await server.stop() }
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

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PGDUMP_TESTS === '1')(
  'rehearses a restore and removes its temporary database after successful and failed verification', { timeout: 60_000 }, async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
      const lastKey = `t/${tenantId}/2026/12/fil_${'501'.padStart(26, '0')}`
      await pool.query(`
        INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
        SELECT 'fil_' || lpad(number::text, 26, '0'), $1, 'local',
          't/' || $1 || '/2026/12/fil_' || lpad(number::text, 26, '0'),
          'Fixture', 'text/plain', number, repeat('a', 64), CASE WHEN number = 502 THEN 'deleted' ELSE 'clean' END, 'template', $2
        FROM generate_series(1, 502) AS number
      `, [tenantId, formId])
      for (const scope of [null, tenantId]) {
        await appendAudit(pool, { tenantId: scope, actor: { type: 'system', id: null }, action: 'backup.fixture',
          subject: { type: 'form', id: formId }, data: { marker: 'audit integrity fixture' } })
      }
      const [audit] = await pool.query('SELECT count(*)::text AS count FROM core.audit_chain')
      expect(Number(audit?.count)).toBeGreaterThanOrEqual(2)
      const directory = await mkdtemp(join(tmpdir(), 'wf-backup-verify-test-'))
      try {
        const maintenance = join(directory, 'connection')
        const archive = join(directory, 'snapshot')
        await writeFile(maintenance, url, { mode: 0o600 })
        const create = (output: string) => runInstallationCli(['backup', 'create', '--database-url-file', maintenance, '--output', output])
        const verify = (input: string) => runInstallationCli(['backup', 'verify', '--database-url-file', maintenance, '--input', input])
        const temporaryDatabases = () => pool.query("SELECT datname FROM pg_database WHERE datname ~ '^wrongform_verify_[0-9a-f]{32}$' ORDER BY datname")
        const baseline = await temporaryDatabases()
        const created = await create(archive)
        expect(created.code, created.stderr).toBe(0)
        const manifest = join(archive, 'manifest.jsonl')
        const original = await readFile(manifest, 'utf8')
        expect(original).toContain(lastKey)
        await writeFile(manifest, original.replace(/"kind":"object"/gu, '"kind": "object"').replaceAll('\n', '\r\n'))
        const success = await verify(archive)
        expect(success.code, success.stderr).toBe(0)
        expect(success.stdout).not.toContain('audit integrity fixture')
        expect(JSON.parse(success.stdout)).toMatchObject({
          verified: true, auditChains: '2', totals: { tenants: '1', forms: '1', files: '501', auditEntries: audit?.count },
        })
        expect(await temporaryDatabases()).toEqual(baseline)
        await writeFile(manifest, original.replace(/"forms":"1"/u, '"forms":"2"'))
        const countMismatch = await verify(archive)
        expect(countMismatch.code).not.toBe(0)
        expect(countMismatch.stderr).toContain('backup.verify_counts')
        expect(await temporaryDatabases()).toEqual(baseline)
        const differentKey = lastKey.replace('/12/', '/11/')
        await writeFile(manifest, original.replace(lastKey, differentKey))
        const inventoryMismatch = await verify(archive)
        expect(inventoryMismatch.code).not.toBe(0)
        expect(inventoryMismatch.stderr).toContain('backup.verify_objects')
        expect(inventoryMismatch.stderr).not.toContain(differentKey)
        expect(await temporaryDatabases()).toEqual(baseline)

        await pool.transaction(async tx => {
          await tx.query('SET LOCAL session_replication_role = replica')
          await tx.query("UPDATE core.audit_log SET data = '{}' WHERE tenant_id = $1 AND action = 'backup.fixture'", [tenantId])
        })
        const inconsistentArchive = join(directory, 'inconsistent')
        const inconsistent = await create(inconsistentArchive)
        expect(inconsistent.code, inconsistent.stderr).toBe(0)
        const auditMismatch = await verify(inconsistentArchive)
        expect(auditMismatch.code).not.toBe(0)
        expect(auditMismatch.stderr).toContain('backup.verify_audit')
        expect(await temporaryDatabases()).toEqual(baseline)
        expect(await pool.query('SELECT id FROM core.forms WHERE tenant_id = $1', [tenantId])).toEqual([{ id: formId }])
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
  })
