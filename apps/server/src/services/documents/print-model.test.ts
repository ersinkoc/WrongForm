import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { loadDocumentPrintModel, loadDocumentPrintSource } from './print-model.js'
import { projectDocumentPrintScope } from './print-projection.js'

const tenantId = 'tnt_' + 'A'.repeat(26)
const formId = 'frm_' + 'A'.repeat(26)
const workspaceId = 'ws_' + 'A'.repeat(26)
const scope = { tenantId, workspaceId, submissionId: 'sub_A' }
const pluginId = 'fixture-fields'
const nowAnchor = new Date('2026-03-16T08:30:00Z')
const createdAt = new Date('2026-03-16T09:00:00Z')
const baseSchema = emptySchema('tr')
const field = { kind: 'field' as const, type: `${pluginId}/text`, typeVersion: 1, props: {}, layout: { span: 12 } }
const stored = {
  id: scope.submissionId, formId, versionId: 'fv_' + 'A'.repeat(26), version: 3, title: 'Ekip başvurusu', tenantName: 'Örnek kuruluş',
  number: 42, status: 'done', createdAt, tags: ['archived'], values: { route: 'done' },
  pluginLock: { [pluginId]: '1.0.0' }, tenantSettings: { timezone: 'Europe/Istanbul' },
  sessionId: 'rs_A', locale: 'tr', nowAnchor,
  linkContext: { prefill: {}, url: { campaign: 'archive' } }, verified: {},
  schema: {
    ...baseSchema, settings: { ...baseSchema.settings, mode: 'wizard', locales: ['tr', 'en'],
      wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: false },
      statuses: [{ key: 'done', label: { en: 'Done', tr: 'Tamamlandı' }, color: 'green', final: true }],
    },
    print: { ...baseSchema.print, paper: 'A5', orientation: 'landscape', showEmpty: true },
    pages: [
      { id: 'pg_01', children: ['nd_01'], next: [{ when: 'route == "done"', goto: 'pg_03' }] },
      { id: 'pg_02', children: [] }, { id: 'pg_03', children: ['nd_02', 'nd_03'] },
    ],
    nodes: {
      nd_01: { ...field, id: 'nd_01', key: 'route' },
      nd_02: { ...field, id: 'nd_02', key: 'computed', type: `${pluginId}/datetime`, logic: { value: '$now' } },
      nd_03: { ...field, id: 'nd_03', key: 'hidden', logic: { visible: 'false' } },
    },
  },
}

function fixture(row: (typeof stored & { readonly scriptLock?: Readonly<Record<string, unknown>> }) | null = stored, version = '1.0.0',
  scripts: Awaited<ReturnType<SqlExecutor['query']>> = []) {
  const query = vi.fn<SqlExecutor['query']>()
  query.mockImplementation(async sql => sql.includes('effective_tenant_plugins')
    ? [{ id: pluginId, version, candidate: 'fixture-a', dependsOn: [] }]
    : sql.includes('tenant_script_versions') ? scripts : row ? [row] : [])
  const registries = createRegistryCatalog(() => new Set([pluginId]))
  const definition = {
    name: 'text', kind: 'field', version: 1, exprType: 'string', propsSchema: v.strictObject({}), valueSchema: () => v.string().nullable(),
  }
  registries.fields.register(pluginId, definition)
  const datetime = { ...definition, name: 'datetime', exprType: 'datetime' }
  registries.fields.register(pluginId, datetime)
  return { query, kernel: { registries, isCurrentPlugin: vi.fn(() => true) } }
}

test('builds the same print model from the original publication and replays its wizard route', async () => {
  const { query, kernel } = fixture()
  const model = await loadDocumentPrintModel({ query }, kernel, scope)
  expect(await loadDocumentPrintModel({ query }, kernel, scope)).toEqual(model)
  expect(model).toMatchObject({
    tenant: { name: stored.tenantName }, form: { title: stored.title, version: 3, locale: 'tr' }, values: stored.values,
    submission: { id: stored.id, number: 42, status: 'done', statusLabel: 'Tamamlandı', createdAt: createdAt.toISOString() },
    options: { paper: 'A5', orientation: 'landscape', showEmpty: true, marginsMm: baseSchema.print.marginsMm },
  })
  expect(model.state.nodes.get('nd_02')?.value).toBe(nowAnchor.toISOString())
  expect(model.state.nodes.get('nd_03')).toMatchObject({ visible: false, value: null })
  expect([...model.state.pages].filter(([, page]) => page.visited).map(([id]) => id)).toEqual(['pg_01', 'pg_03'])
  expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining('fv.id = s.form_version_id'), [tenantId, workspaceId, stored.id])
  expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('effective_tenant_plugins'), [tenantId])
})

test('uses the creation time and publication language when the original session is gone', async () => {
  const { query, kernel } = fixture({ ...stored, status: 'historic', locale: 'fr', nowAnchor: createdAt, sessionId: stored.id })
  const model = await loadDocumentPrintModel({ query }, kernel, scope)
  expect(model.form.locale).toBe('tr')
  expect(model.submission.statusLabel).toBe('historic')
  expect(model.state.nodes.get('nd_02')?.value).toBe(createdAt.toISOString())
  expect(query.mock.calls[0]?.[0]).toContain('COALESCE(rs.now_anchor, s.created_at)')
})

test('replays public verification values while keeping protected contacts out of the print model', async () => {
  const nodes = {
    ...stored.schema.nodes,
    nd_02: { ...stored.schema.nodes.nd_02, type: `${pluginId}/text`, logic: { value: '$session.verified.email' } },
    nd_03: { ...stored.schema.nodes.nd_03, logic: { visible: 'true', value: '$session.verified.phone' } },
  }
  const { query, kernel } = fixture({
    ...stored,
    verified: { email: { keyVersion: 1, ciphertext: 'sealed-contact' }, phone: '+905550000000' },
    schema: { ...stored.schema, nodes },
  })

  const model = await loadDocumentPrintModel({ query }, kernel, scope)

  expect(model.state.nodes.get('nd_02')?.value).toBeNull()
  expect(model.state.nodes.get('nd_03')?.value).toBe('+905550000000')
  expect(model.values).toEqual(stored.values)
  expect(query).toHaveBeenCalledTimes(2)
})

test('requires a printable response and its locked plugin version', async () => {
  const missing = fixture(null)
  await expect(loadDocumentPrintModel({ query: missing.query }, missing.kernel, scope)).rejects.toMatchObject({ code: 'submissions.not_found' })
  expect(missing.query).toHaveBeenCalledOnce()
  expect(missing.query.mock.calls[0]?.[0]).toContain('s.deleted_at IS NULL AND s.anonymized_at IS NULL')
  const upgraded = fixture(stored, '2.0.0')
  await expect(loadDocumentPrintModel({ query: upgraded.query }, upgraded.kernel, scope)).rejects.toMatchObject({ code: 'plugin.unavailable' })
})

test('replays a published script for PDF data and shares it with the document template', async () => {
  const script = { id: 'tsc_' + '1'.repeat(26), version: 1, sourceHash: 'a'.repeat(64) }
  const input = {
    ...stored, scriptLock: { 'tenant.show': script }, schema: {
      ...stored.schema, nodes: { ...stored.schema.nodes, nd_03: { ...stored.schema.nodes.nd_03, logic: { visible: 'tenant.show()' } } },
    },
  }
  const { query, kernel } = fixture(input, '1.0.0', [{ name: 'show', kind: 'function', source: 'export default () => true' }])
  const source = await loadDocumentPrintSource({ query }, kernel, scope)
  expect(source.model.state.nodes.get('nd_03')?.visible).toBe(true)
  expect(source.functions.has('tenant.show')).toBe(true)
  expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining('v.version = wanted.version'), [tenantId, JSON.stringify([{ name: 'show', kind: 'function', ...script }])])

  const missing = fixture(input)
  await expect(loadDocumentPrintSource({ query: missing.query }, missing.kernel, scope)).rejects.toMatchObject({ code: 'plugin.unavailable' })
  const failed = fixture(input, '1.0.0', [{ name: 'show', kind: 'function', source: 'export default () => { throw new Error("private") }' }])
  await expect(loadDocumentPrintSource({ query: failed.query }, failed.kernel, scope)).rejects.toMatchObject({ code: 'plugin.unavailable' })
})

test('evaluates print conditions separately for each stored response', async () => {
  const schema = { ...stored.schema, settings: { ...baseSchema.settings, statuses: stored.schema.settings.statuses },
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04'] }],
    nodes: {
      nd_01: { ...field, id: 'nd_01', key: 'applicant' },
      nd_02: { ...field, id: 'nd_02', key: 'tax_no', print: { hidden: 'applicant != "company"' } },
      nd_03: { ...field, id: 'nd_03', key: 'decision', print: { hidden: '$submission.status != "done"' } },
      nd_04: { ...field, id: 'nd_04', key: 'internal', print: { hidden: true } },
    } }
  async function printedKeys(row: { readonly status: string; readonly applicant: string }) {
    const values = { applicant: row.applicant, tax_no: 'T-1', decision: 'ok', internal: 'note' }
    const { query, kernel } = fixture({ ...stored, status: row.status, values, schema } as never)
    const { model, fieldDefinitions } = await loadDocumentPrintSource({ query }, kernel, scope)
    return Object.keys(projectDocumentPrintScope(model, fieldDefinitions).values)
  }
  expect(await printedKeys({ status: 'done', applicant: 'company' })).toEqual(['applicant', 'tax_no', 'decision'])
  expect(await printedKeys({ status: 'new', applicant: 'person' })).toEqual(['applicant'])
})
