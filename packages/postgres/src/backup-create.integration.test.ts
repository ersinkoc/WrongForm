import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { createBackup } from '@wrongform/server'
import { expect, test } from 'vitest'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates a private backup inventory from the exact exported database snapshot', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const directory = await mkdtemp(join(tmpdir(), 'wf-backup-create-'))
    const binary = Buffer.from('PGDMP fixture archive bytes')
    const addFile = async () => {
      const id = newId('fil')
      const key = `t/${tenantId}/2026/12/${id}`
      await pool.query(`
        INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id)
        VALUES ($1,$2,'local',$3,'Private original name.txt','text/plain',10,'clean','template',$4)
      `, [id, tenantId, key, formId])
      return { id, key }
    }
    try {
      const first = await addFile()
      const output = join(directory, 'complete')
      const result = await createBackup(pool, url, output, async (connection, snapshot, path) => {
        expect(connection === url).toBe(true)
        expect(snapshot).toMatch(/^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$/u)
        await addFile()
        await writeFile(path, binary)
      })
      expect(result).toMatchObject({ directory: output, totals: { files: '1' },
        archive: { name: 'database.dump', sha256: createHash('sha256').update(binary).digest('hex') } })
      expect((await stat(output)).mode & 0o777).toBe(0o700)
      for (const name of ['database.dump', 'manifest.jsonl']) expect((await stat(join(output, name))).mode & 0o777).toBe(0o600)
      const manifest = await readFile(join(output, 'manifest.jsonl'), 'utf8')
      expect(manifest).not.toContain('Private original name')
      const lines: unknown[] = manifest.trimEnd().split('\n').map(line => JSON.parse(line))
      expect(lines).toHaveLength(2)
      expect(lines[0]).toMatchObject({
        kind: 'backup', version: 1, kernelVersion: expect.any(String), postgresVersion: expect.any(String),
        archive: result.archive, totals: { files: '1' },
        migrations: expect.arrayContaining([expect.objectContaining({ name: '0001_core.sql' })]),
      })
      expect(lines[1]).toEqual({
        kind: 'object', id: first.id, tenantId, adapter: 'local', storageKey: first.key, size: '10', sha256: null, status: 'clean',
      })
      expect(await readdir(output)).toEqual(['database.dump', 'manifest.jsonl'])
      await expect(createBackup(pool, url, output)).rejects.toMatchObject({ code: 'backup.output_unavailable' })
      expect(await readFile(join(output, 'database.dump'))).toEqual(binary)
      const incomplete = join(directory, 'incomplete')
      await expect(createBackup(pool, url, incomplete, async (_connection, _snapshot, path) => {
        await writeFile(path, 'partial output')
        throw new Error('test dump failure')
      })).rejects.toThrow('test dump failure')
      await expect(stat(incomplete)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 20_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_PGDUMP_TESTS === '1')(
  'runs the installation backup command with pg_dump and a private connection file', { timeout: 30_000 }, async () => {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const { tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
      await pool.query(`INSERT INTO core.document_preview_jobs (tenant_id, id, input, input_version, expires_at)
        VALUES ($1, gen_random_uuid(), decode('00', 'hex'), 1, now() + interval '1 minute')`, [tenantId])
      const directory = await mkdtemp(join(tmpdir(), 'wf-backup-cli-'))
      try {
        const source = join(directory, 'connection')
        const output = join(directory, 'complete')
        await writeFile(source, url, { mode: 0o600 })
        const result = await runInstallationCli(['backup', 'create', '--database-url-file', source, '--output', output])
        expect(result.code, result.stderr).toBe(0)
        expect(result.stdout).not.toContain(url)
        const path = join(output, 'database.dump')
        const archive = await readFile(path)
        expect(archive.subarray(0, 5).toString('ascii')).toBe('PGDMP')
        const { stdout: inventory } = await promisify(execFile)('pg_restore', ['--list', path])
        expect(inventory).toMatch(/\bTABLE core document_preview_jobs\b/u)
        expect(inventory).not.toMatch(/\bTABLE DATA core document_preview_jobs\b/u)
        expect(JSON.parse(result.stdout)).toMatchObject({
          directory: output, archive: { sha256: createHash('sha256').update(archive).digest('hex') },
        })
      } finally { await rm(directory, { recursive: true, force: true }) }
    })
  })
