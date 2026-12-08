import { v } from '@oxog/vld'
import type { WrongformKernel } from '@wrongform/kernel'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import type { HttpRoute } from '../../http/route.js'
import { activeMagicLinkProvider } from './magic-link-http.js'
import { activePasskeyProvider, installationPasskeyScope } from './passkey-http.js'
import { activePasswordProvider } from './password-login.js'

const providerSchema = v.enum(['password', 'magic-link', 'passkey'])
const responseSchema = v.strictObject({ providers: v.array(providerSchema), passkeyOrigin: v.string().exactOptional() })

export function createAuthProvidersRoute(
  kernel: Pick<WrongformKernel, 'plugins' | 'registries' | 'platformNotificationsAvailable'>,
  reportNotificationFailure: () => void,
  publicUrl?: string,
): HttpRoute {
  const scope = publicUrl ? installationPasskeyScope(publicUrl) : null
  return {
    method: 'get', path: '/api/v1/auth/providers', operationId: 'getAuthProviders', summary: 'List available sign-in methods',
    parameters: [{ name: 'tenant', in: 'query', required: false, schema: slugSchema }],
    responses: { 200: { description: 'Available primary sign-in methods', schema: responseSchema } },
    async handler({ customDomain }) {
      const providers: v.infer<typeof providerSchema>[] = []
      const canSend = activeMagicLinkProvider(kernel) && await kernel.platformNotificationsAvailable().catch(() => {
        reportNotificationFailure()
        return false
      })
      if (activePasswordProvider(kernel)) providers.push('password')
      if (canSend && activeMagicLinkProvider(kernel)) providers.push('magic-link')
      const passkeyOrigin = scope?.validOrigin && !customDomain && activePasskeyProvider(kernel) ? scope.origin : undefined
      if (passkeyOrigin) providers.push('passkey')
      return Response.json({ providers, ...(passkeyOrigin && { passkeyOrigin }) }, { headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
