import { createHmac, hkdfSync } from 'node:crypto'
import { createWrongformKernel, digestOpaqueToken, emptySchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormEmailRenderer, registerSubmissionCorrectionDelivery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { protectVerifiedResponseEmail } from './verified-response-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['ordinary', 'encrypted'] as const)('retries correction authorization delivery for an %s recipient and skips closed requests', async protection => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const id = newId('sub')
    const address = 'verified@example.test'
    const privateNote = 'Only show the respondent this private note'
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('tr')])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta,respondent_email,verified_email_hash)
      VALUES ($1,$2,$3,$4,1,'{}','{}',$5,$6)`, [id, tenantId, formId, versionId, address, 'a'.repeat(64)])
    const contactKeys = protection === 'encrypted' && await protectVerifiedResponseEmail(database, masterKey, { tenantId, formId, versionId, submissionId: id, address })
    await pool.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://forms.example.test')")
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { consumers } = kernel.events
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected transactional outbox')
      const processor = new EventProcessor(outbox, consumers)
      const send = vi.fn<Parameters<typeof registerSubmissionCorrectionDelivery>[0]['send']>()
        .mockRejectedValueOnce(new Error('SMTP transient failure')).mockResolvedValue(undefined)
      const consumer = registerSubmissionCorrectionDelivery({ consumers, masterKey, send, publicUrl: 'https://fallback.example.test',
        render: await createFormEmailRenderer(), ...(contactKeys && { contactKeys }) })
      const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-correction.v1', 32))
      const now = new Date()
      async function queue(createdAt: Date, expiresAt: Date, completedAt: Date | null = null) {
        const correctionId = newId('cor')
        const token = createHmac('sha256', key).update(JSON.stringify([tenantId, id, correctionId])).digest('base64url')
        const payload = await outbox.transaction({ tenantId, requestId: newId('req'), actor: { kind: 'system' }, now }, async tx => {
          await tx.query(`INSERT INTO core.submission_correction_requests
            (id,tenant_id,submission_id,note,token_digest,created_at,expires_at,completed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [correctionId, tenantId, id, privateNote, digestOpaqueToken(token), createdAt, expiresAt, completedAt])
          return tx.emit('core.notify_correction_requested', { correctionId }, { subject: { type: 'submission', id } })
        })
        return { payload, correctionId, token }
      }
      const start = new Date(now.getTime() - 10_000)
      const deadline = new Date(now.getTime() + 3600_000)
      const open = await queue(start, deadline)
      const expired = await queue(start, new Date(now.getTime() - 1_000))
      const closed = await queue(start, deadline, start)
      await expect(processor.consume(consumer.id, open.payload)).rejects.toThrow('SMTP transient failure')
      expect(await processor.consume(consumer.id, open.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, open.payload)).toBe('duplicate')
      expect(await processor.consume(consumer.id, expired.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, closed.payload)).toBe('consumed')
      if (protection === 'encrypted') {
        await pool.query('UPDATE core.submissions SET verified_email_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, '0'.repeat(64)])
        const changed = await queue(start, deadline)
        expect(await processor.consume(consumer.id, changed.payload)).toBe('consumed')
        expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_correction_completed'
          AND payload->'data'->>'correctionId' = $2`, [tenantId, changed.correctionId])).toEqual([{ data: { correctionId: changed.correctionId, outcome: 'skipped' } }])
      }
      expect(send).toHaveBeenCalledTimes(2)
      const first = send.mock.calls[0]?.[1]
      const delivered = send.mock.calls[1]?.[1]
      expect(delivered?.content?.text).toContain('https://forms.example.test/e/review#' + open.token + '.')
      const firstProof = first?.content?.text.match(/\/e\/review#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
      const deliveredProof = delivered?.content?.text.match(/\/e\/review#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
      if (!firstProof || !deliveredProof) expect.unreachable('Expected the emailed proofs')
      expect(firstProof).not.toBe(deliveredProof)
      expect(await pool.query('SELECT authorization_digest FROM core.submission_correction_requests WHERE id = $1', [open.correctionId]))
        .toEqual([{ authorization_digest: digestOpaqueToken(deliveredProof) }])
      expect(first).toMatchObject({ template: 'form-correction', to: address, locale: 'tr', data: {},
        content: { subject: 'Realtime form · Yanıtınız için düzeltme istendi' } })
      expect(first?.content?.text).toContain('https://forms.example.test/e/review#' + open.token)
      expect(first?.content?.text).not.toContain(privateNote)
      const completed = await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_correction_completed'", [tenantId])
      expect(completed).toHaveLength(protection === 'encrypted' ? 4 : 3)
      expect(JSON.stringify(completed)).not.toContain(address)
      expect(completed).toEqual(expect.arrayContaining([
        { data: { correctionId: open.correctionId, outcome: 'sent' } },
        { data: { correctionId: expired.correctionId, outcome: 'skipped' } },
        { data: { correctionId: closed.correctionId, outcome: 'skipped' } },
      ]))
    } finally { await kernel.stop() }
  })
}, 20_000)
