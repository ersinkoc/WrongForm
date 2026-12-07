import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { aggregateQuerySchema } from '@wrongform/builder-core/query'
import { createRegistryCatalog, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { readSubmissionAggregate, submissionAggregateCatalog } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const shape = { kind: 'field', typeVersion: 1, layout: { span: 12 }, props: {} } as const
const nodes: Node[] = [
  { ...shape, id: newId('nd'), key: 'team', type: 'sample-fields/select', props: { options: [
    { value: 'blue', label: { en: 'Blue team' } }, { value: 'green', label: { en: 'Green team' } },
    { value: 'small', label: { en: 'Small group' } },
  ] } },
  { ...shape, id: newId('nd'), key: 'score', type: 'sample-fields/number' },
  { ...shape, id: newId('nd'), key: 'secret', type: 'sample-fields/number', sensitive: true },
]
const schema: FormSchema = { ...emptySchema('en'), pages: [{ id: newId('pg'), children: nodes.map(node => node.id) }],
  nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
const count = [{ op: 'count', as: 'total' }]
const canary = 'private-aggregate-canary@example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('groups real rows within publication and workspace and hides sparse cells and labels', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('aggregate-fixture', 'Aggregate fixture', '{}')")
    const tenantId = newId('tnt')
    const foreignTenant = newId('tnt')
    for (const [id, slug] of [[tenantId, 'aggregate-left'], [foreignTenant, 'aggregate-right']] as const) {
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$2,'active','aggregate-fixture')", [id, slug])
    }
    const workspaceId = newId('ws')
    const otherWorkspace = newId('ws')
    const foreignWorkspace = newId('ws')
    for (const [id, owner] of [[workspaceId, tenantId], [otherWorkspace, tenantId], [foreignWorkspace, foreignTenant]] as const) {
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Aggregate')", [id, owner])
    }
    async function addVersion(tenant: string, form: string, number: number) {
      const version = newId('fv')
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,$4,$5::jsonb,'fixture','{}',0,'fixture')
      `, [version, tenant, form, number, schema])
      return version
    }
    async function addForm(tenant: string, workspace: string, slug: string, edition = 1) {
      const form = newId('frm')
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,$4,$4,'published',$5::jsonb,'fixture')
      `, [form, tenant, workspace, slug, schema])
      const version = await addVersion(tenant, form, edition)
      await pool.query('UPDATE core.forms SET current_version_id = $1 WHERE tenant_id = $2 AND id = $3', [version, tenant, form])
      return { form, version, tenant }
    }
    const current = await addForm(tenantId, workspaceId, 'aggregate-form', 2)
    const previous = await addVersion(tenantId, current.form, 1)
    const other = await addForm(tenantId, otherWorkspace, 'aggregate-neighbor')
    const foreign = await addForm(foreignTenant, foreignWorkspace, 'aggregate-form')

    async function addAnswers(form: typeof current, items: ReadonlyArray<{ team: string; score?: unknown; status?: string; omit?: 'delete' | 'anonymize' }>,
      from = 1) {
      for (const [index, item] of items.entries()) {
        await pool.query(`
          INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, status, "values", meta,
            respondent_email, created_at, deleted_at, anonymized_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'{}',$8,'2026-03-01 02:15:00+02',
            CASE WHEN $9::text = 'delete' THEN now() END, CASE WHEN $9::text = 'anonymize' THEN now() END)
        `, [newId('sub'), form.tenant, form.form, form.version, from + index, item.status ?? 'new',
          { team: item.team, score: item.score ?? null, secret: 991 }, canary, item.omit ?? null])
      }
    }

    await addAnswers(current, [
      { team: 'blue', score: 2 }, { team: 'blue', score: 3 }, { team: 'blue', score: 4 },
      { team: 'green', score: 80 }, { team: 'green', score: 100 }, { team: 'green', score: canary },
      { team: 'small', score: 999 }, { team: 'small', score: 999 },
      { team: canary, status: canary }, { team: canary, status: canary }, { team: canary, status: canary },
      { team: 'blue', score: 500, omit: 'anonymize' }, { team: 'blue', score: 800, omit: 'delete' },
    ])
    await addAnswers({ ...current, version: previous }, [{ team: 'blue', score: 900 }], 100)
    for (const form of [other, foreign]) await addAnswers(form, [{ team: 'blue' }, { team: 'blue' }, { team: 'blue' }])

    const registries = createRegistryCatalog(() => new Set(['sample-fields']))
    const scope = { tenantId, workspaceId, formId: current.form, versionId: current.version }
    const propsSchema = v.object({})
    for (const [name, exprType] of [['select', 'string'], ['number', 'number']] as const) {
      const field = { name, kind: 'field', version: 1, exprType, propsSchema }
      registries.fields.register('sample-fields', field)
    }
    const definitions = registries.fields.list().map(entry => ({ entry, kind: 'field' as const, version: 1, propsSchema }))
    const catalog = submissionAggregateCatalog(schema, definitions, 'en')
    const database = identityDatabase(pool)
    const run = (input: unknown, overridden = scope) =>
      database.withTenant(tenantId, tx => readSubmissionAggregate(tx, overridden, catalog, aggregateQuerySchema.parse(input)))

    const grouped = await run({ groupBy: [{ field: 'values.team' }], metrics: [...count,
      { op: 'sum', field: 'values.score', as: 'scoreSum' }, { op: 'countDistinct', field: 'values.score', as: 'scoreKinds' },
    ], sort: [{ by: 'scoreSum', dir: 'desc' }] })
    expect(grouped).toEqual({ suppressed: true, rows: [
      { 'values.team': 'Blue team', total: 3, scoreSum: 9, scoreKinds: 3 },
      { 'values.team': 'Green team', total: 3, scoreSum: null, scoreKinds: null },
      { 'values.team': null, total: 3, scoreSum: null, scoreKinds: null },
    ] })
    expect(JSON.stringify(grouped)).not.toContain(canary)
    expect(await run({ groupBy: [{ field: 'status' }, { field: 'createdAt', bucket: 'week' }], metrics: count,
      sort: [{ by: 'total', dir: 'desc' }], limit: 1 })).toEqual({ suppressed: false,
      rows: [{ status: 'New', createdAt: '2026-02-23', total: 9 }] })
    expect(await run({ filter: { field: 'values.team', op: 'eq', value: 'small' }, metrics: count }))
      .toEqual({ rows: [], suppressed: true })
    expect(await run({ filter: { field: 'values.team', op: 'isEmpty' }, metrics: count }))
      .toEqual({ rows: [{ total: 3 }], suppressed: false })
    expect(await run({ metrics: count })).toEqual({ rows: [{ total: 12 }], suppressed: false })
    expect(await run({ metrics: count }, { ...scope, workspaceId: otherWorkspace })).toEqual({ rows: [], suppressed: false })
    expect(await run({ metrics: count }, { ...scope, formId: foreign.form })).toEqual({ rows: [], suppressed: false })
    expect(await run({ groupBy: [{ field: 'values.team' }], metrics: count }, { ...scope, versionId: previous }))
      .toEqual({ rows: [], suppressed: false })
  })
}, 20_000)
