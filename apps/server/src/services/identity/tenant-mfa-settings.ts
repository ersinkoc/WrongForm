import { v } from '@oxog/vld'
import { readTenantSecurityPolicy, WfError, writeTenantMfaPolicy } from '@wrongform/kernel'
import type { IdentitySessions, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { roleIdSchema } from '../../api/schemas/tenant-roles.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readSessionCredentials } from '../../http/security.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { activePasskeyProvider, installationPasskeyScope } from './passkey-http.js'
import { tenantMfaConfiguration, tenantMfaSatisfied, tenantMfaSupportsSso, tenantRequiresMfa } from './tenant-mfa-policy.js'
import { clientMatchesNetwork } from './tenant-network.js'
import { activeTotpProvider } from './totp-http.js'

const path = '/api/v1/tenant/mfa-policy'
const roleCollection = 'tenant-mfa-role-options'
const role = v.strictObject({ id: roleIdSchema, key: v.string(), name: v.string() })
const rolePage = v.strictObject({ items: v.array(role), nextCursor: v.string().nullable() })

const schema = tenantMfaConfiguration.extend({ availableMethods: v.array(v.enum(['totp', 'passkey'])) })
const response = { description: 'Organization verification policy', schema, headers: etagHeader }

export function createTenantMfaSettingsRoutes({ kernel, sessions, publicUrl, platformTtlHours }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'plugins' | 'registries'>
  readonly sessions: Pick<IdentitySessions, 'verify'>
  readonly publicUrl: string
  readonly platformTtlHours: number
}): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  const usablePasskeyOrigin = installationPasskeyScope(publicUrl).validOrigin

  async function current(tx: SqlExecutor, tenantId: string, clientIp: string | null) {
    const settings = await readTenantSecurityPolicy(tx, tenantId, platformTtlHours)
    if (!settings) throw new WfError('tenant.not_found', 'The organization was not found')
    if (!clientMatchesNetwork(settings.policy.ipAllowlist ?? [], clientIp)) {
      throw new WfError('auth.tenant_network_denied', 'Use an approved network to access this organization')
    }
    const availableMethods: v.infer<typeof schema>['availableMethods'] = []
    if (activeTotpProvider(kernel)) availableMethods.push('totp')
    if (usablePasskeyOrigin && activePasskeyProvider(kernel)) availableMethods.push('passkey')
    return { ...settings, availableMethods }
  }

  type Settings = Awaited<ReturnType<typeof current>>
  function tag(tenantId: string, { revision, availableMethods }: Settings) {
    return recordTag(['tenant-mfa-policy', tenantId, revision, availableMethods])
  }
  function render(tenantId: string, settings: Settings) {
    const { policy: { mfa, allowedMfaMethods }, availableMethods } = settings
    return jsonResponse({ requirement: mfa, methods: allowedMfaMethods, availableMethods }, 200,
      { 'Cache-Control': 'no-store', ETag: tag(tenantId, settings) })
  }

  return [{
    path, method: 'get', operationId: 'readTenantMfaPolicy', summary: 'Read organization verification policy',
    authentication: 'required', responses: { 200: response },
    async handler({ clientIp }) {
      return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId, clientIp)))
    },
  }, {
    path: '/api/v1/tenant/mfa-role-options', method: 'get', operationId: 'listTenantMfaRoleOptions',
    summary: 'List active roles for organization verification policy', authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Organization verification role options', schema: rolePage } },
    async handler({ request, clientIp }) {
      const { limit, after } = pagination(request, roleCollection, roleIdSchema)
      const rows = await read(async (tx, { tenantId }) => {
        await current(tx, tenantId, clientIp)
        return tx.query(`
          SELECT id, key, name FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
        `, [tenantId, after, limit + 1])
      })
      return jsonResponse(page(roleCollection, rows.map(row => role.parse(row)), limit), 200, { 'Cache-Control': 'no-store' })
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'changeTenantMfaPolicy', summary: 'Update organization verification policy',
    authentication: 'required', parameters: [ifMatch], body: tenantMfaConfiguration, maxBodyBytes: 16_384, responses: { 200: response },
  }, async ({ request, clientIp }, { requirement, methods }) => {
    const { token } = readSessionCredentials(request)
    const session = token && await sessions.verify(token)
    if (!session || session.mfaPending) throw new WfError('auth.unauthenticated', 'Authentication is required')
    return mutate(async (tx, { tenantId, actor }) => {
      if (session.tenantId !== tenantId || session.userId !== actor.id) throw new WfError('auth.forbidden', 'An active organization session is required')
      const settings = await current(tx, tenantId, clientIp)
      checkRevision(request, tag(tenantId, settings))
      if (requirement !== 'optional') {
        if (settings.policy.enforceSso && !tenantMfaSupportsSso({ mfa: requirement, allowedMfaMethods: methods })) {
          throw new WfError('validation.tenant_mfa_sso_method', 'Allow an authenticator app before combining organization SSO and required MFA')
        }
        if (methods.some(method => !settings.availableMethods.includes(method))) {
          throw new WfError('validation.tenant_mfa_provider_required', 'Choose available verification methods')
        }
        if (typeof requirement === 'object') {
          const roles = await tx.query(`SELECT key FROM core.roles WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL FOR SHARE`,
            [tenantId, requirement.requiredForRoles])
          if (roles.length !== requirement.requiredForRoles.length) throw new WfError('validation.tenant_mfa_role', 'Choose active organization roles')
        }
        const [membership] = await tx.query(`
          SELECT r.key FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
          WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.archived_at IS NULL
          FOR SHARE OF m, r
        `, [tenantId, actor.id])
        const role = membership?.key
        if (typeof role !== 'string') throw new WfError('auth.forbidden', 'An active organization membership is required')
        if (tenantRequiresMfa(requirement, role) && !tenantMfaSatisfied(methods, session)) {
          throw new WfError('validation.tenant_mfa_activation_signin_required', 'Verify with an allowed method before requiring MFA')
        }
      }
      const updated = await writeTenantMfaPolicy(tx, { tenantId, actorId: actor.id }, settings.revision, requirement, methods, platformTtlHours)
      return render(tenantId, { ...settings, ...updated })
    })
  })]
}
