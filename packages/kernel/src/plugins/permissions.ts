import { v } from '@oxog/vld'

const fixedPermissions = v.enum([
  'storage:own', 'forms:read', 'submissions:read', 'submissions:write',
  'files:read', 'files:write', 'documents:generate', 'notify:send',
  'ai:invoke', 'http:routes', 'jobs', 'secrets', 'tenants:iterate', 'identity:passwords', 'identity:totp', 'identity:magic-links', 'identity:passkeys',
  'identity:oidc', 'identity:saml', 'identity:scim', 'audit:capture', 'webhooks:deliver',
])

const hookPermission = v.string().regex(/^hooks:[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/)
const eventPermission = v.string().regex(/^events:subscribe:(?:[a-zA-Z0-9_-]+|\*)(?:\.(?:[a-zA-Z0-9_-]+|\*))*$/)

const hostname = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/
const networkPermission = v.string().refine(permission => {
  if (!permission.startsWith('network:')) return false
  const host = permission.slice('network:'.length)
  return host.length <= 253 && hostname.test(host)
}, 'Expected a network hostname permission.')

export const pluginPermissionSchema: v.Schema<string, unknown, unknown> = v.union([
  fixedPermissions, hookPermission, eventPermission, networkPermission,
])
export type PluginPermission = v.infer<typeof pluginPermissionSchema>

export function createPermissionCheck(
  manifest: { readonly trust: string; readonly permissions: readonly PluginPermission[] },
  approved: ReadonlySet<string>,
): (permission: PluginPermission) => boolean {
  const permissions = new Set(manifest.permissions.filter(permission => approved.has(permission)))
  if (manifest.trust !== 'core') {
    permissions.delete('tenants:iterate')
    permissions.delete('identity:passwords')
    permissions.delete('identity:totp')
    permissions.delete('identity:magic-links')
    permissions.delete('identity:passkeys')
    permissions.delete('identity:oidc')
    permissions.delete('identity:saml')
    permissions.delete('identity:scim')
    permissions.delete('audit:capture')
    permissions.delete('webhooks:deliver')
  }
  return permission => permissions.has(permission)
}
