import { v } from '@oxog/vld'
import { lockTenantPluginCatalog, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { pluginId } from '../../api/schemas/platform-plugins.js'
import { pluginSecretName, putTenantPluginSecret, tenantPluginPage, tenantPluginSchema, updateTenantPlugin } from '../../api/schemas/tenant-plugins.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { noStore } from '../tenancy/platform-records.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'

const path = '/api/v1/plugins'
const idParameter = { name: 'id', in: 'path', required: true, schema: pluginId } as const
const installRecord = tenantPluginSchema.extend({ candidate: v.string().nullable(), preferenceRevision: v.string().nullable() })
  .transform(({ candidate, preferenceRevision, ...state }) => ({ candidate, preferenceRevision, state }))
type Installation = v.infer<typeof installRecord>
type PluginKernel = Pick<WrongformKernel, 'events' | 'requests' | 'configurations' | 'secrets' | 'services' | 'isCurrentPlugin'>

const catalog = `
  SELECT p.id, p.version, p.status, p.candidate_digest AS candidate, p.display_name AS "displayName", p.description,
    p.depends_on AS "dependsOn", COALESCE(choice.enabled, false) AS "configuredEnabled", active.plugin_id IS NOT NULL AS enabled,
    p.config_schema AS "configSchema", COALESCE(choice.config, '{}'::jsonb) AS config, choice.updated_at::text AS "preferenceRevision",
    COALESCE((SELECT jsonb_agg(declaration || jsonb_build_object('configured', EXISTS (
      SELECT 1 FROM core.secrets s WHERE s.tenant_id = $1 AND s.owner = p.id AND s.name = declaration->>'name'
    )) ORDER BY position) FROM jsonb_array_elements(p.secrets) WITH ORDINALITY AS declared(declaration, position)), '[]'::jsonb) AS secrets
  FROM core.tenant_plugin_catalog p
  LEFT JOIN core.tenant_plugins choice ON choice.tenant_id = $1 AND choice.plugin_id = p.id
  LEFT JOIN core.effective_tenant_plugins($1) active ON active.plugin_id = p.id
  WHERE (p.configured OR choice.plugin_id IS NOT NULL)
`

async function loadPlugin(tx: SqlExecutor, tenantId: string, id: string) {
  const [row] = await tx.query(`${catalog} AND p.id = $2`, [tenantId, id])
  if (!row) throw new WfError('plugin.not_found', 'The plugin was not found')
  return installRecord.parse(row)
}

function pluginRevision(tenantId: string, { state, candidate, preferenceRevision }: Installation) {
  return { body: state, etag: recordTag(['tenant-plugin', tenantId, candidate, preferenceRevision, state]) }
}

function requireCurrent(kernel: PluginKernel, plugin: Installation): void {
  if (plugin.state.status !== 'installed' || !kernel.isCurrentPlugin?.(plugin.state.id, plugin.candidate)) {
    throw new WfError('conflict.plugin_unavailable', 'The plugin installation is not available')
  }
}

async function requireDependencies(tx: SqlExecutor, tenantId: string, dependsOn: readonly string[]): Promise<void> {
  if (!dependsOn.length) return
  const active = await tx.query('SELECT plugin_id FROM core.effective_tenant_plugins($1) WHERE plugin_id = ANY($2::text[])', [tenantId, dependsOn])
  if (active.length !== dependsOn.length) throw new WfError('conflict.plugin_dependency', 'Enable the required plugin dependencies first')
}

async function requireUnused(tx: SqlExecutor, tenantId: string, id: string): Promise<void> {
  const dependents = await tx.query(`
    WITH RECURSIVE dependent(id) AS (
      SELECT $2::text
      UNION
      SELECT p.id FROM core.tenant_plugin_catalog p JOIN dependent d ON d.id = ANY(p.depends_on)
    )
    SELECT 1 FROM dependent d JOIN core.effective_tenant_plugins($1) p ON p.plugin_id = d.id WHERE d.id <> $2 LIMIT 1
  `, [tenantId, id])
  if (dependents.length) throw new WfError('conflict.plugin_in_use', 'Disable the active dependent plugins first')
}

export function createTenantPluginRoutes(kernel: PluginKernel): readonly HttpRoute[] {
  const { configurations, secrets } = kernel
  const { read } = tenantManagement(kernel, 'plugins:read')
  const { read: readForWrite, mutate } = tenantManagement(kernel, 'plugins:manage')

  async function requireSecretInstallation(tx: SqlExecutor, tenantId: string, id: string, name: string) {
    const current = await loadPlugin(tx, tenantId, id)
    requireCurrent(kernel, current)
    if (!current.state.secrets.some(secret => secret.name === name)) throw new WfError('secret.not_found', 'The tenant plugin secret was not found')
    return current
  }

  return [{
    path, method: 'get', operationId: 'listTenantPlugins', summary: 'List available plugins and tenant settings',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Tenant plugin page', schema: tenantPluginPage } },
    async handler({ request }) {
      const { after, limit } = pagination(request, 'tenant-plugins', pluginId)
      const items = await read(async (tx, { tenantId }) => {
        const rows = await tx.query(`${catalog} AND ($2::text IS NULL OR p.id > $2) ORDER BY p.id LIMIT $3`, [tenantId, after, limit + 1])
        return v.array(installRecord).parse(rows).map(item => item.state)
      })
      return jsonResponse(page('tenant-plugins', items, limit), 200, noStore)
    },
  }, {
    path: `${path}/{id}`, method: 'get', operationId: 'getTenantPlugin', summary: 'Read tenant plugin activation and configuration',
    authentication: 'required', parameters: [idParameter],
    responses: { 200: { description: 'Tenant plugin state', schema: tenantPluginSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = pluginId.parse(params.id)
      const result = await read(async (tx, { tenantId }) => pluginRevision(tenantId, await loadPlugin(tx, tenantId, id)))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: `${path}/{id}`, method: 'patch', operationId: 'updateTenantPlugin', summary: 'Set tenant plugin activation and configuration',
    authentication: 'required', parameters: [idParameter, { ...ifMatch, required: false }], body: updateTenantPlugin, maxBodyBytes: 65_536,
    responses: { 200: { description: 'Tenant plugin state', schema: tenantPluginSchema, headers: etagHeader } },
  }, async ({ params, request }, patch) => {
    const id = pluginId.parse(params.id)
    const result = await mutate(async (tx, { tenantId }) => {
      await lockTenantPluginCatalog(tx)
      const installation = await loadPlugin(tx, tenantId, id)
      const revision = pluginRevision(tenantId, installation)
      if (request.headers.has('if-match')) checkRevision(request, revision.etag)
      const current = installation.state
      if (patch.enabled === true || patch.config !== undefined) requireCurrent(kernel, installation)
      if (patch.config !== undefined && !current.configSchema) throw new WfError('validation.plugin_config', 'The plugin has no tenant configuration')
      if (patch.enabled === true) await requireDependencies(tx, tenantId, current.dependsOn)
      if (patch.enabled === false && current.enabled) await requireUnused(tx, tenantId, id)

      const config = patch.config === undefined ? null : configurations.validateTenantInput(id, patch.config)
      if (config === null && patch.enabled === true && current.configSchema) configurations.validateTenantInput(id, current.config)
      const [difference] = config === null ? [] : await tx.query(`
        SELECT COALESCE((SELECT config FROM core.tenant_plugins WHERE tenant_id = $1 AND plugin_id = $2), '{}'::jsonb)
          IS DISTINCT FROM $3::jsonb AS changed
      `, [tenantId, id, config])
      const configChanged = difference?.changed === true
      const enabled = patch.enabled ?? current.configuredEnabled
      const stateChanged = enabled !== current.configuredEnabled
      if (!stateChanged && !configChanged) return revision

      await tx.query(`
        INSERT INTO core.tenant_plugins AS choice (tenant_id, plugin_id, enabled, config)
        VALUES ($1, $2, $3, COALESCE($4::jsonb, '{}'::jsonb))
        ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET enabled = EXCLUDED.enabled,
          config = COALESCE($4::jsonb, choice.config), updated_at = clock_timestamp()
      `, [tenantId, id, enabled, configChanged ? config : null])
      const data = { pluginId: id, version: current.version }
      const subject = { type: 'plugin', id }
      if (stateChanged) await tx.emit(enabled ? 'plugin.enabled' : 'plugin.disabled', data, { subject })
      if (configChanged) await tx.emit('plugin.config_updated', data, { subject })
      return pluginRevision(tenantId, await loadPlugin(tx, tenantId, id))
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), jsonBodyRoute({
    path: `${path}/{id}/secrets/{name}`, method: 'put', operationId: 'putTenantPluginSecret', summary: 'Store a declared tenant plugin secret',
    authentication: 'required', parameters: [idParameter, { name: 'name', in: 'path', required: true, schema: pluginSecretName }],
    body: putTenantPluginSecret, maxBodyBytes: 65_536, responses: {
      204: { description: 'Secret stored' }, 409: { description: 'Plugin installation or secret changed during validation' },
    },
  }, async ({ params, request }, { value }) => {
    const id = pluginId.parse(params.id)
    const name = pluginSecretName.parse(params.name)
    const validator = kernel.services.tenantSecretValidator(id, name)
    const beforeValidation = validator && await readForWrite(async (tx, { tenantId }) => {
      const { candidate } = await requireSecretInstallation(tx, tenantId, id, name)
      if (!secrets) throw new WfError('plugin.unavailable', 'The secret store is unavailable')
      return { candidate, revision: await secrets.revisionWithin(tx, { tenantId, owner: id, name }) }
    })
    if (validator) {
      let accepted = false
      try { accepted = await validator(value, request.signal) } catch { request.signal.throwIfAborted() }
      request.signal.throwIfAborted()
      if (validator !== kernel.services.tenantSecretValidator(id, name)) {
        throw new WfError('conflict.plugin_unavailable', 'The plugin installation changed during secret validation')
      }
      if (accepted !== true) throw new WfError('validation.plugin_secret', 'The plugin secret could not be validated')
    }
    await mutate(async (tx, { tenantId }) => {
      await lockTenantPluginCatalog(tx)
      const current = await requireSecretInstallation(tx, tenantId, id, name)
      if (validator !== kernel.services.tenantSecretValidator(id, name) || (beforeValidation && current.candidate !== beforeValidation.candidate)) {
        throw new WfError('conflict.plugin_unavailable', 'The plugin installation changed during secret validation')
      }
      if (!secrets) throw new WfError('plugin.unavailable', 'The secret store is unavailable')
      const address = { tenantId, owner: id, name }
      if (beforeValidation) {
        if (!await secrets.putIfCurrentWithin(tx, address, value, beforeValidation.revision)) {
          throw new WfError('conflict.stale', 'The plugin secret changed during validation')
        }
      } else await secrets.putWithin(tx, address, value)
      await tx.emit('plugin.secret_updated', { pluginId: id, version: current.state.version }, { subject: { type: 'plugin', id } })
    })
    return new Response(null, { status: 204, headers: noStore })
  })]
}
