import { v } from '@oxog/vld'
import { pluginInstallationSchema } from '@wrongform/kernel'

export const pluginId = pluginInstallationSchema.shape.id
const candidate = v.string().regex(/^[0-9a-f]{64}$/u)
const installation = v.strictObject({
  id: pluginId, packageName: v.string().nullable(), version: v.string(), trust: v.enum(['core', 'platform']),
  status: v.enum(['installed', 'disabled', 'failed']), error: v.string().nullable(), candidate: candidate.nullable(),
  displayName: v.record(v.string()), description: v.record(v.string()),
  requestedPermissions: v.array(v.string()), approvedPermissions: v.array(v.string()),
})

export const pluginInstallationsPage = v.strictObject({ items: v.array(installation), nextCursor: v.string().nullable() })
export const approvePluginSchema = v.strictObject({ candidate })
export const approvedPluginSchema = v.strictObject({ restartRequired: v.literal(true) })
