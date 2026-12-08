import { scimCredentialTenant, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import type { HttpRequest } from '../../http/route.js'

export const scimBasePath = '/api/v1/plugins/auth-scim/v2'
const headers = { 'Content-Type': 'application/scim+json', 'Cache-Control': 'no-store' }

export function scimJson(value: unknown, status = 200, location?: string) {
  return Response.json(value, { status, headers: location ? { ...headers, Location: location } : headers })
}

export function scimProblem(status: number, detail: string, scimType?: string) {
  return Response.json({
    schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: String(status), detail, ...(scimType && { scimType }),
  }, { status, headers: status === 401 ? { ...headers, 'WWW-Authenticate': 'Bearer realm="WrongForm SCIM"' } : headers })
}

export async function scimCredentialFromRequest(event: HttpRequest, namespace: 'scim-discovery-ip' | 'scim-directory-ip') {
  if (event.customDomain) return scimProblem(404, 'The directory resource was not found')
  try {
    await event.consumeRateLimit({ namespace, subject: event.clientIp ?? 'unavailable', limit: 180, windowMs: 60_000 })
  } catch (error) {
    if (error instanceof WfError && error.code === 'rate_limited') return scimProblem(429, 'The request rate limit has been reached')
    throw error
  }
  const token = /^Bearer ([^\s,]+)$/iu.exec(event.request.headers.get('authorization') ?? '')?.[1]
  const tenantId = token && scimCredentialTenant(token)
  return token && tenantId ? { token, tenantId } : scimProblem(401, 'A valid directory credential is required')
}

export function activeScimProvider(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>) {
  const provider = kernel.registries.authProviders.get('auth-scim/scim')
  return provider?.scim && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.scim : null
}
