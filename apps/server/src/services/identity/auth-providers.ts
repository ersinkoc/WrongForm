import { v } from '@oxog/vld'
import type { WrongformKernel } from '@wrongform/kernel'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import type { HttpRoute } from '../../http/route.js'
import { activeMagicLinkProvider } from './magic-link-http.js'
import { activePasswordProvider } from './password-login.js'

const providerSchema = v.enum(['password', 'magic-link'])
const responseSchema = v.strictObject({ providers: v.array(providerSchema) })

export function createAuthProvidersRoute(
  kernel: Pick<WrongformKernel, 'plugins' | 'registries' | 'platformNotificationsAvailable'>,
  reportNotificationFailure: () => void,
): HttpRoute {
  return {
    method: 'get', path: '/api/v1/auth/providers', operationId: 'getAuthProviders', summary: 'List available sign-in methods',
    parameters: [{ name: 'tenant', in: 'query', required: false, schema: slugSchema }],
    responses: { 200: { description: 'Available primary sign-in methods', schema: responseSchema } },
    async handler() {
      const providers: v.infer<typeof providerSchema>[] = []
      const canSend = activeMagicLinkProvider(kernel) && await kernel.platformNotificationsAvailable().catch(() => {
        reportNotificationFailure()
        return false
      })
      if (activePasswordProvider(kernel)) providers.push('password')
      if (canSend && activeMagicLinkProvider(kernel)) providers.push('magic-link')
      return Response.json({ providers }, { headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
