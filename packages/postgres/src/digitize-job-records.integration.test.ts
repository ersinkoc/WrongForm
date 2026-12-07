import { tmpdir } from 'node:os'
import { v } from '@oxog/vld'
import { createWrongformKernel, newId, readTenantPermissions, runCoreMigrations } from '@wrongform/kernel'
import { claimDigitizeJob, enqueueDigitizeJob, readDigitizeJob, writeDigitizeProgress } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records digitization and dispatch atomically and fences old attempts', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 153))
    const [existing] = await pool.query(`
      SELECT workspace_id, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId])
    const { workspace_id: workspaceId, created_by: userId } = v.object({ workspace_id: v.string(), created_by: v.string() }).parse(existing)
    const fileId = newId('fil')
    await pool.query("UPDATE core.roles SET permissions = ARRAY['ai:use','forms:create'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const permissions = await database.withTenant(tenantId, tx => readTenantPermissions(tx, userId, tenantId)) ?? expect.unreachable()
    await pool.query(`
      INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
      VALUES ($1,$2,'local',$5,'scan.pdf','application/pdf',8,$3,'quarantined','ai',$4)
    `, [fileId, tenantId, 'a'.repeat(64), workspaceId, `t/${tenantId}/2026/12/${fileId}`])
    const origin = { tenantId, actor: { kind: 'user' as const, id: userId }, requestId: 'digitize-synthetic', now: new Date(), locale: 'tr' }
    const scope = { ...origin, permissions }
    const input = { workspaceId, fileId, mode: 'single' as const, locale: 'tr' }
    const kernel = await createWrongformKernel({ directory: tmpdir(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const outbox = kernel.events.outbox ?? expect.unreachable()
      const queue = () => outbox.transaction(origin, tx => enqueueDigitizeJob(tx, scope, input))
      const read = (id: string) => database.withTenant(tenantId, tx => readDigitizeJob(tx, scope, id))
      const events = () => pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.ai_digitize_requested'", [tenantId])
      await expect(queue()).rejects.toMatchObject({ code: 'conflict.digitize_source_not_clean' })
      await pool.query("UPDATE core.files SET status = 'clean' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      await expect(outbox.transaction(origin, async tx => {
        await enqueueDigitizeJob(tx, scope, input)
        throw new Error('transaction rollback')
      })).rejects.toThrow('transaction rollback')
      expect(await events()).toEqual([])
      expect(await pool.query('SELECT id FROM core.ai_digitize_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])

      const { id } = await queue()
      expect(await events()).toMatchObject([{ payload: { subject: { type: 'ai_digitize', id }, data: {} } }])
      expect(await read(id)).toMatchObject({ id, status: 'queued', processedPages: 0, totalPages: null, revision: 1 })
      await expect(database.withTenant(tenantId, tx => readDigitizeJob(tx, { ...scope, actor: { kind: 'user', id: newId('usr') } }, id)))
        .rejects.toMatchObject({ code: 'ai.not_found' })
      expect(await database.withTenant(newId('tnt'), tx => tx.query('SELECT id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, id])))
        .toEqual([])
      const job = { tenantId, id }
      const first = newId('aij')
      const second = newId('aij')
      const claim = (attempt: string) => database.withTenant(tenantId, tx => claimDigitizeJob(tx, job, attempt))
      const progress = (attempt: string, page: number, total: number) =>
        database.withTenant(tenantId, tx => writeDigitizeProgress(tx, job, attempt, page, total))
      expect(await claim(first)).toMatchObject({ ...input, actor: origin.actor })
      expect(await progress(first, 1, 2)).toBe(true)
      expect(await read(id)).toMatchObject({ status: 'running', revision: 3, processedPages: 1, totalPages: 2 })
      expect(await claim(second)).toMatchObject({ ...input, actor: origin.actor })
      expect(await progress(first, 2, 2)).toBe(false)
      expect(await progress(second, 1, 2)).toBe(true)
      expect(await progress(second, 1, 2)).toBe(false)
      expect(await progress(second, 2, 3)).toBe(false)
      expect(await progress(second, 2, 2)).toBe(true)
      expect(await read(id)).toMatchObject({ status: 'running', revision: 6, processedPages: 2, totalPages: 2 })
      await pool.query("UPDATE core.files SET status = 'rejected' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      await expect(read(id)).rejects.toMatchObject({ code: 'conflict.digitize_source_not_clean' })
    } finally { await kernel.stop() }
  })
}, 30_000)
