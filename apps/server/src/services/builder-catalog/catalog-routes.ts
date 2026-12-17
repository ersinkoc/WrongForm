import { v } from '@oxog/vld'
import { blockFragmentSchema, can, localeSchema, textSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { builderCatalogSchema, checkResultSchema, jsonObjectSchema } from '../../api/schemas/builder-catalog.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { inspectDatasetBindings } from '../datasets/option-bindings.js'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { responseRetentionIssues } from '../gdpr/retention-policy.js'
import { enabledFields, enabledFunctions, enabledValidators } from './contributions.js'
import { inspectFormMedia } from '../files/published-form-media.js'
import { activeDraftFunctions, activeDraftValidators, referencedDraftValidators, tenantValidatorParamsSchema } from '../scripts/draft-functions.js'
import { checkDraftSchema } from './draft-check.js'

type CatalogKernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'enabledTenantPlugins' | 'builderLintPlugins' | 'builderPanelPlugins'>
type Catalog = v.infer<typeof builderCatalogSchema>
const fieldMetadata = v.object({
  category: v.string(), icon: v.string(), label: textSchema, defaultProps: jsonObjectSchema,
  pii: v.boolean().exactOptional(),
  ai: v.object({ description: v.string(), propsHint: v.string().exactOptional() }),
})
const pluginBlock = v.object({
  label: textSchema, category: v.string(), fragment: blockFragmentSchema, ai: v.object({ description: v.string() }),
})
const storedBlock = v.strictObject({
  id: v.string(), name: v.string(), version: v.number(), description: v.string(), fragment: blockFragmentSchema,
})
const noStore = { 'Cache-Control': 'no-store' }

function sortById<T extends { id: string }>(items: T[]): T[] {
  return items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

async function readBlocks(tx: SqlExecutor, tenantId: string, locale: string) {
  const rows = await tx.query(`
    SELECT b.id, b.name, b.description, v.version, v.fragment
    FROM core.blocks b JOIN core.block_versions v ON v.tenant_id = b.tenant_id AND v.block_id = b.id AND v.version = b.current_version
    WHERE b.tenant_id = $1 AND b.archived_at IS NULL
  `, [tenantId])
  const language = localeSchema.safeParse(locale).data ?? 'en'
  return rows.map(row => {
    const { id, name, description, version, fragment } = storedBlock.parse(row)
    return { id, source: 'tenant' as const, label: { [language]: name }, version, fragment, description }
  })
}

async function catalog(tx: SqlExecutor, registries: CatalogKernel['registries'], enabled: ReadonlySet<string>,
  tenantId: string, locale: string): Promise<Catalog> {
  const fields: Catalog['fields'] = []
  for (const { entry, kind, version, propsSchema } of enabledFields(registries, enabled)) {
    const data = fieldMetadata.safeParse(entry)
    if (!data.success) continue
    const { category, icon, label, defaultProps, pii, ai: { description, propsHint } } = data.data
    fields.push({ id: entry.fullName, kind, version, category, icon, label, defaultProps,
      ...(pii !== undefined && { pii }),
      propsSchema: jsonObjectSchema.parse(propsSchema.toJSONSchema()), ai: { description, ...(propsHint !== undefined && { propsHint }) } })
  }
  const installedValidators = enabledValidators(registries, enabled)
  const validators: Catalog['validators'] = [...installedValidators.values()].map(({ entry, kind, paramsSchema }) => ({
    id: entry.fullName, kind, paramsSchema: jsonObjectSchema.parse(paramsSchema.toJSONSchema()),
    ...('messageKey' in entry && typeof entry.messageKey === 'string' && { messageKey: entry.messageKey }),
  }))
  const tenantParams = jsonObjectSchema.parse(tenantValidatorParamsSchema.toJSONSchema())
  for (const id of (await activeDraftValidators(tx, tenantId)).keys()) {
    if (!installedValidators.has(id)) validators.push({ id, kind: 'local', source: 'tenant', paramsSchema: tenantParams })
  }
  const functions = [...enabledFunctions(registries, enabled)].map(([name, { id, signature }]) => ({
    id, name, signature: jsonObjectSchema.parse({ ...signature, returns: typeof signature.returns === 'function' ? 'unknown' : signature.returns }),
  }))
  const blocks: Catalog['blocks'] = await readBlocks(tx, tenantId, locale)
  for (const entry of registries.blocks.list({ pluginIds: [...enabled] })) {
    const data = pluginBlock.safeParse(entry)
    if (!data.success) continue
    const { label, fragment, category, ai } = data.data
    blocks.push({ id: entry.fullName, source: 'plugin', label, fragment, category, description: ai.description })
  }
  return { fields: sortById(fields), validators: sortById(validators), functions: sortById(functions), blocks: sortById(blocks) }
}

export function createBuilderCatalogRoutes(kernel: CatalogKernel, maximumNewRuleDays?: number,
  content?: Pick<TenantContentReader, 'read'>): readonly HttpRoute[] {
  const withScope = withFormReadScope(kernel, content)
  return [{
    path: '/api/v1/registry', method: 'get', operationId: 'getBuilderCatalog', summary: 'List the active builder contributions',
    authentication: 'required', parameters: [{ in: 'query', name: 'workspaceId', required: false, schema: workspaceIdSchema }],
    responses: { 200: { description: 'Builder catalog', schema: builderCatalogSchema } },
    async handler({ request }) {
      const workspaceId = new URL(request.url).searchParams.get('workspaceId')
      const result = await withScope(async (tx, scope, authority) => {
        if (workspaceId !== null) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        else if (!can(scope.permissions, 'forms:read')) throw new WfError('auth.forbidden', 'Permission to read tenant forms is required')
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const result = await catalog(tx, kernel.registries, enabled, scope.tenantId, scope.locale)
        const lintPlugins = kernel.builderLintPlugins(enabled)
        const edit = can(scope.permissions, 'forms:edit', workspaceId === null ? undefined : { workspaceId })
        const panelPlugins = edit ? kernel.builderPanelPlugins(enabled) : []
        return { ...result, ...(lintPlugins.length && { lintPlugins }), ...(panelPlugins.length && { panelPlugins }) }
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: '/api/v1/forms/{id}/check', method: 'post', operationId: 'checkFormDraft', summary: 'Check the saved draft for publication',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'Draft checks', schema: checkResultSchema } },
    async handler({ params }) {
      const result = await withScope(async (tx, scope, authority) => {
        const { schema, rev, workspaceId } = await loadDraft(tx, scope, formIdSchema.parse(params.id))
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const media = await inspectFormMedia(tx, scope.tenantId, workspaceId, schema)
        const datasets = await inspectDatasetBindings(tx, scope.tenantId, schema)
        const functions = await activeDraftFunctions(tx, scope.tenantId)
        const validators = referencedDraftValidators(schema).size > 0 ? await activeDraftValidators(tx, scope.tenantId) : undefined
        const issues = [...checkDraftSchema(schema, kernel.registries, enabled, functions, validators), ...media.issues, ...datasets,
          ...responseRetentionIssues(schema, maximumNewRuleDays)]
        return { rev, valid: !issues.some(issue => issue.severity === 'error'), issues }
      })
      return jsonResponse(result, 200, noStore)
    },
  }]
}
