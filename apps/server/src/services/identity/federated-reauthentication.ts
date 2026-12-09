import { WfError } from '@wrongform/kernel'
import type { IdentitySessions } from '@wrongform/kernel'

export const reauthenticationDestination = '/admin/account/security'
export const reauthenticationFailure = reauthenticationDestination + '?sessionVerification=failed'

export async function finishFederatedReauthentication(
  complete: () => ReturnType<IdentitySessions['completeFederatedReauthentication']>,
) {
  try { return await complete() }
  catch (error) {
    if (error instanceof WfError && ['auth.invalid_credentials', 'auth.tenant_network_denied', 'tenant.suspended'].includes(error.code)) return null
    throw error
  }
}
