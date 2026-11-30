import { tenantIdSchema } from '../db/tenant.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const marker = 'wf_live_'

export function createApiKeyToken(tenantId: string) {
  const token = `${marker}${createOpaqueToken()}.${tenantIdSchema.parse(tenantId)}`
  return { token, prefix: token.slice(0, 12), digest: digestOpaqueToken(token) }
}

export function readApiKeyToken(token: string): { readonly tenantId: string; readonly digest: string } | null {
  const [secret, scope, extra] = token.split('.')
  if (!secret?.startsWith(marker) || extra !== undefined || !opaqueTokenSchema.safeParse(secret.slice(marker.length)).success) return null
  const tenantId = tenantIdSchema.safeParse(scope)
  return tenantId.success ? { tenantId: tenantId.data, digest: digestOpaqueToken(token) } : null
}
