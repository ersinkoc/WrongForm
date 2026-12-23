import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { EventCatalog, newId, Outbox, runMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { advanceWorkflowRun, enqueueWorkflowInput, remindWorkflowTask } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { testDatabasePort, withTestDatabase } from './test-database.js'
import { postgresDriver } from './index.js'

interface Tenant {
  readonly id: string
  readonly form: string
  readonly workflow: string
  readonly run: string
}

async function scoped(sql: SqlExecutor, tenantId: string): Promise<void> {
  await sql.query('SET LOCAL ROLE wrongform_app')
  await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
}

async function seed(sql: SqlExecutor, fixture?: { definition: Record<string, unknown>; state: Record<string, unknown> }): Promise<Tenant> {
  await sql.query('RESET ROLE')
  const id = newId('tnt')
  const workspace = newId('wsp')
  const form = newId('frm')
  const workflow = newId('wfl')
  const run = newId('wfr')
  await sql.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,'Workflow test','active','workflow-test')", [id, id.replace('_', '-').toLowerCase()])
  await sql.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Workflow test')", [workspace, id])
  await sql.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
    VALUES ($1, $2, $3, 'Workflow test', 'workflow-fixture', 'draft', '{}', 'system')`, [form, id, workspace])
  await scoped(sql, id)
  await sql.query("INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Fixture','{}')", [workflow, id, form])
  await sql.query("INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by) VALUES ($1,$2,1,$3::jsonb,'system')", [id, workflow, fixture?.definition ?? {}])
  await sql.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [id, workflow])
  await sql.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
    VALUES ($1,$2,$3,1,'fixture-response','event-1','running',$4::jsonb)`, [run, id, workflow, fixture?.state ?? {}])
  await sql.query(`INSERT INTO core.workflow_tasks (id, tenant_id, run_id, token_id, step_id, kind, assignee_type, assignee_id, spec)
    VALUES ($1,$2,$3,'tok_1','st_approval','approval','user','user','{}')`, [newId('wft'), id, run])
  await sql.query(`INSERT INTO core.workflow_waits (id, tenant_id, run_id, token_id, event_type)
    VALUES ($1,$2,$3,'tok_1','submission.updated')`, [newId('wfw'), id, run])
  if (!fixture) await sql.query("INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input) VALUES ($1,$2,'start','{\"kind\":\"start\"}')", [id, run])
  return { id, form, workflow, run }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('workflow persistence is tenant-scoped, immutable and idempotent', async () => {
  const pool = postgresDriver({ url: `postgres://wrongform:wrongform@127.0.0.1:${testDatabasePort}/wrongform`, max: 1 })
  const rollback = new Error('Roll back isolated workflow fixture')
  try {
    await runMigrations(pool)
    await expect(pool.transaction(async sql => {
      await sql.query("INSERT INTO core.plans (id, name, limits) VALUES ('workflow-test', 'Fixture', '{}') ON CONFLICT DO NOTHING")
      const first = await seed(sql)
      const second = await seed(sql)
      for (const table of ['workflows', 'workflow_versions', 'workflow_runs', 'workflow_tasks', 'workflow_waits', 'workflow_run_inputs']) {
        const rows = await sql.query(`SELECT tenant_id FROM core.${table}`)
        expect(rows).toEqual([{ tenant_id: second.id }])
      }
      const duplicate = await sql.query(`INSERT INTO core.workflow_runs
        (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,'fixture-response','event-1','running','{}')
        ON CONFLICT (tenant_id, workflow_id, trigger_key) DO NOTHING RETURNING id`, [newId('wfr'), second.id, second.workflow])
      expect(duplicate).toEqual([])
      const duplicateInput = await sql.query(`INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input)
        VALUES ($1,$2,'start','{}') ON CONFLICT (tenant_id, run_id, input_key) DO NOTHING RETURNING ordinal`, [second.id, second.run])
      expect(duplicateInput).toEqual([])
      expect(await sql.query(`UPDATE core.workflow_run_inputs SET processed_at = statement_timestamp()
        WHERE tenant_id = $1 AND run_id = $2 RETURNING input`, [second.id, second.run])).toEqual([{ input: { kind: 'start' } }])
      expect(await sql.query(`UPDATE core.workflow_waits SET closed_at = statement_timestamp()
        WHERE tenant_id = $1 AND run_id = $2 RETURNING run_id`, [second.id, second.run])).toEqual([{ run_id: second.run }])

      async function reject(statement: string, values: readonly string[], code: string) {
        await sql.query('SAVEPOINT workflow_bad_write')
        await expect(sql.query(statement, values)).rejects.toMatchObject({ code })
        await sql.query('ROLLBACK TO SAVEPOINT workflow_bad_write')
        await sql.query('RELEASE SAVEPOINT workflow_bad_write')
      }
      await reject("UPDATE core.workflow_versions SET definition = '{}' WHERE workflow_id = $1", [second.workflow], '42501')
      await reject("UPDATE core.workflow_run_inputs SET input = '{}' WHERE run_id = $1", [second.run], '42501')
      await reject("INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input) VALUES ($1,$2,'foreign','{}')",
        [second.id, first.run], '23503')
      await reject("INSERT INTO core.workflow_run_inputs (tenant_id, run_id, input_key, input) VALUES ($1,$2,'foreign','{}')",
        [first.id, first.run], '42501')
      await reject("UPDATE core.workflows SET current_version = 2 WHERE id = $1", [second.workflow], '23503')
      throw rollback
    })).rejects.toBe(rollback)
  } finally {
    await pool.close()
  }
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('workflow advance retries atomically and concurrent workers consume one input', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool)
    const fixture = await pool.transaction(async tx => {
      await tx.query("INSERT INTO core.plans (id, name, limits) VALUES ('workflow-test', 'Fixture', '{}')")
      return seed(tx, { state: { tokens: [], forks: [], history: [], entries: 0, vars: {} }, definition: {
        version: 1, start: 'st_start', trigger: { kind: 'manual' },
        steps: { st_start: { id: 'st_start', type: 'workflow-core-steps/task', name: { en: 'Start' }, config: {},
          transitions: [{ on: 'done', to: '$end' }] } },
        settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      } })
    })
    const scope = { tenantId: fixture.id, runId: fixture.run }
    const occurredAt = '2026-03-20T15:15:00Z'
    const enqueue = () => pool.transaction(async tx => {
      await scoped(tx, scope.tenantId)
      return enqueueWorkflowInput(tx, scope, 'start', { occurredAt, input: { kind: 'start' } })
    })
    expect((await Promise.all([enqueue(), enqueue()])).sort()).toEqual([false, true])

    async function recordEffect(tx: SqlExecutor) {
      await tx.query(`INSERT INTO core.workflow_waits (id, tenant_id, run_id, token_id, event_type)
        VALUES ($1,$2,$3,'tok_1','workflow.effect.test')`, [newId('wfw'), scope.tenantId, scope.runId])
    }
    const interrupted = new Error('forced interruption after persisting the effect')
    await expect(pool.transaction(async tx => {
      await scoped(tx, scope.tenantId)
      await advanceWorkflowRun(tx, scope, { evaluate: () => true, async persist(sql) {
        await recordEffect(sql)
        throw interrupted
      } })
    })).rejects.toBe(interrupted)

    const attempt = () => pool.transaction(async tx => {
      await scoped(tx, scope.tenantId)
      return advanceWorkflowRun(tx, scope, { evaluate: () => true, async persist(sql, _scope, effects, time) {
        expect(effects).toEqual([{ kind: 'enterStep', stepId: 'st_start', tokenId: 'tok_1' }])
        expect(time).toBe(occurredAt)
        await recordEffect(sql)
      } })
    })
    expect((await Promise.all([attempt(), attempt()])).sort()).toEqual([false, true])
    await pool.transaction(async tx => {
      await scoped(tx, scope.tenantId)
      expect(await tx.query(`SELECT state -> 'tokens' AS tokens FROM core.workflow_runs
        WHERE tenant_id = $1 AND id = $2`, [scope.tenantId, scope.runId])).toEqual([{ tokens: [
        { id: 'tok_1', status: 'active', stepId: 'st_start', enteredAt: occurredAt },
      ] }])
      expect(await tx.query(`SELECT run_id FROM core.workflow_waits
        WHERE tenant_id = $1 AND run_id = $2 AND event_type = 'workflow.effect.test'`, [scope.tenantId, scope.runId]))
        .toEqual([{ run_id: scope.runId }])
      expect(await tx.query(`SELECT input_key FROM core.workflow_run_inputs
        WHERE tenant_id = $1 AND run_id = $2 AND processed_at IS NOT NULL`, [scope.tenantId, scope.runId]))
        .toEqual([{ input_key: 'start' }])
    })
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('workflow reminders are transactional, tenant-scoped and ignored after expiry', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool)
    const fixture = await pool.transaction(async tx => {
      await tx.query("INSERT INTO core.plans (id, name, limits) VALUES ('workflow-test', 'Fixture', '{}')")
      return seed(tx)
    })
    const now = new Date()
    const due = new Date(now.getTime() + 60_000)
    const [task] = await pool.query("UPDATE core.workflow_tasks SET due_at = $3 WHERE tenant_id = $1 AND run_id = $2 RETURNING id",
      [fixture.id, fixture.run, due])
    if (typeof task?.id !== 'string') expect.unreachable('Expected a task')
    const database = identityDatabase(pool, ['outbox'])
    const outbox = new Outbox(database, new EventCatalog())
    const origin = { tenantId: fixture.id, actor: { kind: 'system' } as const, now, requestId: newId('req') }
    const scope = { tenantId: fixture.id, runId: fixture.run }
    const send = (target: string, at: string) => outbox.transaction(origin, tx => remindWorkflowTask(tx, scope, 'tok_1', target, at))
    await send(task.id, now.toISOString())
    await send(task.id, now.toISOString())
    await send(newId('wft'), now.toISOString())
    await pool.query("UPDATE core.workflow_tasks SET status = 'expired' WHERE tenant_id = $1 AND id = $2", [fixture.id, task.id])
    await send(task.id, new Date(now.getTime() + 1_000).toISOString())
    expect(await pool.query('SELECT reminded_at AS at FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [fixture.id, task.id]))
      .toEqual([{ at: now }])
    expect(await pool.query("SELECT payload -> 'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'workflow.task.reminded'", [fixture.id]))
      .toEqual([{ data: { runId: fixture.run, stepId: 'st_approval', dueAt: due.toISOString() } }])
  })
})


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('a killed workflow worker rolls back effects and a fresh worker consumes the same input once', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runMigrations(pool)
    const fixture = await pool.transaction(async tx => {
      await tx.query("INSERT INTO core.plans (id, name, limits) VALUES ('workflow-test', 'Fixture', '{}')")
      return seed(tx, { state: { tokens: [], forks: [], history: [], entries: 0, vars: {} }, definition: {
        version: 1, start: 'st_start', trigger: { kind: 'manual' },
        steps: { st_start: { id: 'st_start', type: 'workflow-core-steps/task', name: { en: 'Start' }, config: {},
          transitions: [{ on: 'done', to: '$end' }] } },
        settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      } })
    })
    const scope = { tenantId: fixture.id, runId: fixture.run }
    const waitId = newId('wfw')
    const database = identityDatabase(pool)
    await database.withTenant(scope.tenantId, tx => enqueueWorkflowInput(tx, scope, 'start', {
      occurredAt: '2026-03-16T12:15:00Z', input: { kind: 'start' },
    }))
    const insert = `INSERT INTO core.workflow_waits (id, tenant_id, run_id, token_id, event_type)
      VALUES ($1,$2,$3,'tok_1','fixture.crash')`
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      const { default: postgres } = await import(process.env.WF_CRASH_POSTGRES)
      const { advanceWorkflowRun } = await import(process.env.WF_CRASH_SERVER)
      const scope = { tenantId: process.env.WF_CRASH_TENANT, runId: process.env.WF_CRASH_RUN }
      const database = postgres(process.env.WF_CRASH_DATABASE, { max: 1 })
      await database.begin(async sql => {
        await sql.unsafe('SET LOCAL ROLE wrongform_app')
        await sql.unsafe("SELECT set_config('app.tenant_id', $1, true)", [scope.tenantId])
        await advanceWorkflowRun({ query: (command, parameters = []) => sql.unsafe(command, parameters) }, scope, {
          evaluate: () => true,
          async persist(tx) {
            await tx.query(process.env.WF_CRASH_INSERT, [process.env.WF_CRASH_WAIT, scope.tenantId, scope.runId])
            process.stdout.write('effect staged')
            await new Promise(() => {})
          },
        })
      })
      await database.end()
    `], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env,
      WF_CRASH_POSTGRES: import.meta.resolve('postgres'), WF_CRASH_SERVER: import.meta.resolve('@wrongform/server'),
      WF_CRASH_TENANT: scope.tenantId, WF_CRASH_RUN: scope.runId, WF_CRASH_DATABASE: url, WF_CRASH_INSERT: insert, WF_CRASH_WAIT: waitId,
    } })
    const exited = once(child, 'exit')
    try {
      const [marker] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(8_000) })
      expect(String(marker)).toBe('effect staged')
      expect(child.kill('SIGKILL')).toBe(true)
      await expect(exited).resolves.toEqual([null, 'SIGKILL'])
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exited
    }
    const waiting = () => pool.query('SELECT id FROM core.workflow_waits WHERE tenant_id = $1 AND id = $2', [scope.tenantId, waitId])
    const markers = () => pool.query(`
      SELECT processed_at IS NOT NULL AS processed FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2
    `, [scope.tenantId, scope.runId])
    expect(await waiting()).toEqual([])
    expect(await markers()).toEqual([{ processed: false }])
    const run = () => database.withTenant(scope.tenantId, tx => advanceWorkflowRun(tx, scope, {
      evaluate: () => true,
      async persist(executor, current, effects) {
        expect(effects).toEqual([{ kind: 'enterStep', stepId: 'st_start', tokenId: 'tok_1' }])
        await executor.query(insert, [waitId, current.tenantId, current.runId])
      },
    }))
    expect(await run()).toBe(true)
    expect(await run()).toBe(false)
    expect(await waiting()).toEqual([{ id: waitId }])
    expect(await markers()).toEqual([{ processed: true }])
  })
}, 20_000)
