import { v } from '@oxog/vld'
import { lockTenantPluginCatalog, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { smtpPluginId } from '../identity/installation-smtp.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { readSmtpPassword, smtpChoiceSchema, smtpOverrideSchema, storeSmtpPassword } from './form-email-delivery.js'
import type { createSmtpRelayPolicy } from './form-email-delivery.js'

type SettingsKernel = Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'secrets'>
const path = '/api/v1/tenant/notifications/smtp'
const response = v.strictObject({
  mode: v.enum(['platform', 'tenant']), relay: v.string().nullable(), from: v.string().nullable(),
  username: v.string().nullable(), hasPassword: v.boolean(),
})
const patchShape = v.discriminatedUnion('mode', [
  v.strictObject({ mode: v.literal('platform') }),
  smtpOverrideSchema.extend({ mode: v.literal('tenant'), password: v.string().min(1).max(2048).exactOptional() }),
])
const patch: v.Schema<v.infer<typeof patchShape>, unknown, unknown> = patchShape.refine(input => input.mode === 'platform' ||
  (input.username !== undefined ? URL.parse(input.relay)?.protocol === 'smtps:' : input.password === undefined),
'SMTP credentials require a username and SMTPS.')
const metadata = v.strictObject({
  version: v.string(), candidate: v.string().nullable(), status: v.string(),
  enabled: v.boolean(), revision: v.string().nullable(), config: smtpChoiceSchema,
})

async function loadSmtpSettings(tx: SqlExecutor, kernel: SettingsKernel, tenantId: string) {
  const [stored] = await tx.query(`
    SELECT p.version, p.candidate_digest AS candidate, p.status, COALESCE(c.enabled, false) AS enabled,
      c.updated_at::text AS revision, COALESCE(c.config, '{}'::jsonb) AS config
    FROM core.tenant_plugin_catalog p
    LEFT JOIN core.tenant_plugins c ON c.tenant_id = $1 AND c.plugin_id = p.id
    WHERE p.id = $2 AND p.configured
  `, [tenantId, smtpPluginId])
  if (!stored) throw new WfError('plugin.not_found', 'The SMTP channel is unavailable')
  const { config, enabled, revision, version, candidate, status } = metadata.parse(stored)
  const smtp = config.smtp
  const body = response.parse({
    mode: enabled && smtp ? 'tenant' : 'platform',
    relay: smtp?.relay ?? null, from: smtp?.from ?? null, username: smtp?.username ?? null,
    hasPassword: smtp ? Boolean(await readSmtpPassword(tx, tenantId, smtp, kernel.secrets)) : false,
  })
  return { body, version, enabled, ready: status === 'installed' && kernel.isCurrentPlugin?.(smtpPluginId, candidate) === true,
    etag: recordTag(['tenant-smtp', tenantId, candidate, revision, body]) }
}

export function createTenantSmtpRoutes(kernel: SettingsKernel, requireRelay: ReturnType<typeof createSmtpRelayPolicy>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'plugins:manage')
  const headers = { 'Cache-Control': 'no-store' }
  const responses = { 200: { description: 'Form email SMTP settings', schema: response, headers: etagHeader } }
  return [{
    path, method: 'get', operationId: 'getTenantSmtp', summary: 'Read the tenant form email route', authentication: 'required', responses,
    async handler() {
      const { body, etag } = await read((tx, { tenantId }) => loadSmtpSettings(tx, kernel, tenantId))
      return jsonResponse(body, 200, { ...headers, ETag: etag })
    },
  }, jsonBodyRoute({
    path, method: 'patch', operationId: 'updateTenantSmtp', summary: 'Update the tenant form email route',
    authentication: 'required', parameters: [ifMatch], body: patch, maxBodyBytes: 8192, responses,
  }, async ({ request }, input) => {
    const { body, etag } = await mutate(async (tx, { tenantId }) => {
      await lockTenantPluginCatalog(tx)
      const current = await loadSmtpSettings(tx, kernel, tenantId)
      checkRevision(request, current.etag)
      const data = { pluginId: smtpPluginId, version: current.version }
      const subject = { type: 'plugin', id: smtpPluginId }
      if (input.mode === 'platform') {
        if (!current.enabled) return current
        await tx.query('UPDATE core.tenant_plugins SET enabled = false, updated_at = clock_timestamp() WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, smtpPluginId])
        await tx.emit('plugin.disabled', data, { subject })
        return loadSmtpSettings(tx, kernel, tenantId)
      }

      if (!current.ready) throw new WfError('conflict.plugin_unavailable', 'The SMTP channel is unavailable')
      const { relay, from, username, password } = input
      await requireRelay(relay)
      const smtp = { relay, from, ...(username && { username }) }
      if (username) {
        if (password) {
          if (!kernel.secrets) throw new WfError('plugin.unavailable', 'The secret store is unavailable')
          await storeSmtpPassword(tx, tenantId, { ...smtp, username }, password, kernel.secrets)
        } else if (!await readSmtpPassword(tx, tenantId, smtp, kernel.secrets)) {
          throw new WfError('validation.notification_password', 'An SMTP password is required for this relay and username')
        }
      }
      if (!password && current.body.mode === 'tenant' && current.body.relay === relay &&
        current.body.from === from && current.body.username === (username ?? null)) return current
      await tx.query(`
        INSERT INTO core.tenant_plugins AS preference (tenant_id,plugin_id,enabled,config)
        VALUES ($1,$2,true,$3::jsonb)
        ON CONFLICT (tenant_id,plugin_id) DO UPDATE SET enabled = true,
          config = preference.config || EXCLUDED.config, updated_at = clock_timestamp()
      `, [tenantId, smtpPluginId, { smtp }])
      if (!current.enabled) await tx.emit('plugin.enabled', data, { subject })
      await tx.emit('plugin.config_updated', data, { subject })
      if (password) await tx.emit('plugin.secret_updated', data, { subject })
      return loadSmtpSettings(tx, kernel, tenantId)
    })
    return jsonResponse(body, 200, { ...headers, ETag: etag })
  })]
}
