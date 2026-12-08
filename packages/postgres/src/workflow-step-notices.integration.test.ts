import { createWrongformKernel, emptySchema, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormEmailRenderer, createWorkflowRuntime, notifyWorkflowMembers, registerWorkflowMemberEmail } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records one notice for each eligible recipient and applies the in-app preference', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const [existing] = await pool.query('SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    if (typeof existing?.id !== 'string') expect.unreachable('Expected fixture member')
    const userId = existing.id
    await pool.query(`UPDATE core.users SET preferences = '{"workflowEmail":true}' WHERE id = $1`, [userId])
    const muted = newId('usr')
    const responseId = newId('sub')
    const versionId = newId('fv')
    const workflowId = newId('wfl')
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query(`
      INSERT INTO core.users (id, name, email, preferences) VALUES ($1,'Muted','muted@example.test','{"workflowInApp":false}')
    `, [muted])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, muted, roleId])
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)
    `, [versionId, tenantId, formId, emptySchema('en'), userId])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    await pool.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$2,$3,$4,1,'{"secret":"not in notification"}','{}')
    `, [responseId, tenantId, formId, versionId])
    const def = {
      version: 1, start: 'st_notify', trigger: { kind: 'manual' },
      steps: { st_notify: { id: 'st_notify', type: 'workflow-core-steps/notify', name: { en: 'Notify' }, config: {},
        transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    await pool.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture',$4::jsonb)", [workflowId, tenantId, formId, def])
    await pool.query('INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
      [tenantId, workflowId, def, userId])
    await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const outbox = kernel.events.outbox ?? expect.unreachable('The runtime needs an outbox')
      const send = vi.fn<Parameters<typeof registerWorkflowMemberEmail>[0]['send']>(async () => {})
      const consumer = registerWorkflowMemberEmail({ consumers: kernel.events.consumers, publicUrl: 'https://forms.example.test',
        render: await createFormEmailRenderer(), send })
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      const now = new Date().toISOString()
      const state = { tokens: [{ id: 'tok_1', stepId: 'st_notify', status: 'active', enteredAt: now }], history: [], forks: [], vars: {}, entries: 1 }
      let acceptedRun: string | undefined
      for (const [mode, expected] of [['eligible', 'sent'], ['muted', 'failed'], ['external', 'failed'], ['email', 'sent'], ['email-disabled', 'failed']] as const) {
        const runId = newId('wfr')
        await pool.query(`
          INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
          VALUES ($1,$2,$3,1,$4,$5,'running',$6::jsonb)
        `, [runId, tenantId, workflowId, responseId, mode, state])
        const runtime = createWorkflowRuntime({
          outbox, registries: kernel.registries, assign: async () => [],
          async invoke(input) {
            const sent = await notifyWorkflowMembers(input, () => undefined, {
              channel: mode === 'email' || mode === 'email-disabled' ? 'email' : 'in-app', template: 'workflow',
              recipients: mode === 'eligible' ? [{ kind: 'user', userId }, { kind: 'user', userId }, { kind: 'user', userId: muted }]
                : mode === 'muted' || mode === 'email-disabled' ? [{ kind: 'user', userId: muted }]
                  : mode === 'email' ? [{ kind: 'user', userId }, { kind: 'user', userId: muted }] : [{ kind: 'email', email: 'outside@example.test' }],
            })
            return { complete: { outcome: sent ? 'sent' : 'failed' } }
          },
        })
        const work = { kind: 'step', tenantId, runId, eventId: newId('evt'), occurredAt: now, tokenId: 'tok_1', stepId: 'st_notify' } as const
        const signal = new AbortController().signal
        await Promise.all([runtime(work, signal), runtime(work, signal)])
        expect(await pool.query(`
          SELECT input #>> '{input,result,complete,outcome}' AS result
          FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'
        `, [tenantId, runId])).toEqual([{ result: expected }])
        if (mode === 'eligible') acceptedRun = runId
      }
      const mail = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.member_email_requested'`, [tenantId])
      expect(mail).toHaveLength(1)
      expect(JSON.stringify(mail[0]?.payload)).not.toContain('not in notification')
      expect(await processor.consume(consumer.id, mail[0]?.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, mail[0]?.payload)).toBe('duplicate')
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]?.[1]).toMatchObject({ template: 'workflow-member', data: {}, content: {
        subject: 'A workflow shared a response with you',
        text: expect.stringContaining('/submissions?response=' + responseId + '&organization=' + tenantId),
      } })
      expect(await pool.query('SELECT user_id AS "userId", kind, data FROM core.notifications WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ userId, kind: 'workflow_notice', data: { runId: acceptedRun, submissionId: responseId, formId } }])
    } finally { await kernel.stop() }
  })
}, 25_000)
