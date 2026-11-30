import { v } from '@oxog/vld'
import { pluginId } from './platform-plugins.js'

const label = v.record(v.string())
const config = v.record(v.json())
export const pluginSecretName = v.string().refine(name => name.trim().length > 0 && !name.includes('\0'), 'Expected a valid secret name.')
const secretMetadata = v.strictObject({ name: pluginSecretName, label, configured: v.boolean() })

export const tenantPluginSchema = v.strictObject({
  id: pluginId, version: v.string(), status: v.enum(['installed', 'disabled', 'failed']),
  displayName: label, description: label, dependsOn: v.array(pluginId), configuredEnabled: v.boolean(), enabled: v.boolean(),
  configSchema: v.record(v.unknown()).nullable(), config, secrets: v.array(secretMetadata),
})

export const tenantPluginPage = v.strictObject({ items: v.array(tenantPluginSchema), nextCursor: v.string().nullable() })
export const updateTenantPlugin = v.strictObject({ enabled: v.boolean().exactOptional(), config: config.exactOptional() })
  .refine(patch => patch.enabled !== undefined || patch.config !== undefined, 'Expected at least one setting.')
export const putTenantPluginSecret = v.strictObject({ value: v.string().min(1) })
