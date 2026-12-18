import { v } from '@oxog/vld'
import type { APIResponse, Page } from '@playwright/test'
import type { DatabasePool } from '@wrongform/kernel'
import { expect, vi } from 'vitest'

const signatures: Readonly<Record<string, readonly string[]>> = {
  updateTenantSettings: ['tenant.updated'],
  updateTenantSmtp: ['plugin.config_updated', 'plugin.config_updated+plugin.enabled',
    'plugin.config_updated+plugin.secret_updated', 'plugin.config_updated+plugin.enabled+plugin.secret_updated', 'plugin.disabled'],
  inviteTenantMember: ['member.invited'],
  acceptTenantInvitation: [],
  acceptTenantInvitationWithProof: ['member.joined'],
  updateTenantMember: ['member.updated'],
  removeTenantMember: ['member.removed'],
  createTenantRole: ['role.created'],
  updateTenantRole: ['role.updated'],
  archiveTenantRole: ['role.deleted'],
  createTenantWorkspace: ['workspace.created'],
  updateTenantWorkspace: ['workspace.updated'],
  archiveTenantWorkspace: ['workspace.deleted'],
  createWorkspaceGrant: ['workspace.grants_changed'],
  updateWorkspaceGrant: ['workspace.grants_changed'],
  revokeWorkspaceGrant: ['workspace.grants_changed'],
  createTenantApiKey: ['apikey.created'],
  revokeTenantApiKey: ['apikey.revoked'],
  updateTenantPlugin: ['plugin.enabled', 'plugin.disabled', 'plugin.config_updated', 'plugin.config_updated+plugin.enabled'],
  putTenantPluginSecret: ['plugin.secret_updated'],
  createPlatformPlan: ['plan.created'],
  updatePlatformPlan: ['plan.updated'],
  updateAiPrice: ['ai.pricing_updated'],
  createPlatformTenant: ['member.joined+tenant.created', 'member.invited+tenant.created'],
  updatePlatformTenant: ['tenant.suspended', 'tenant.updated'],
  resendInitialOwnerInvitation: ['member.invited'],
  approvePlatformPluginPermissions: ['plugin.permissions_approved'],
  retryPlatformJob: ['job.retry_requested'],
}
const platformAudit = new Set(['createPlatformPlan', 'updatePlatformPlan', 'updateAiPrice', 'approvePlatformPluginPermissions', 'retryPlatformJob'])
const writes = new Set(['post', 'patch', 'put', 'delete'])
const management = /^\/api\/(?:platform\/v1\/|v1\/(?:tenant|members|invitations|roles|workspaces|api-keys|plugins|audit)(?:\/|$))/u
const openApi = v.object({ paths: v.record(v.record(v.unknown())) })
const operationSchema = v.object({ operationId: v.string() })

interface ObservedWrite {
  readonly operationId: string
  readonly requestId: string
  readonly expectsEvents: boolean
  readonly tenantId?: string
}

export async function createManagementAuditProbe(base: string, pool: DatabasePool) {
  const { paths } = openApi.parse(await (await fetch(base + '/api/v1/openapi.json')).json())
  const operations = Object.entries(paths).flatMap(([path, verbs]) => {
    if (!management.test(path)) return []
    return Object.entries(verbs).filter(([method]) => writes.has(method)).map(([method, details]) => ({
      method, parts: path.split('/'), operationId: operationSchema.parse(details).operationId,
    }))
  }).filter(({ operationId }) => Object.hasOwn(signatures, operationId))
  expect(operations.map(operation => operation.operationId).sort()).toEqual(Object.keys(signatures).sort())
  const observed: ObservedWrite[] = []

  function record(method: string, url: string, requestId: string | undefined, expectsEvents: boolean, selectedTenant?: string) {
    const { pathname, origin } = new URL(url)
    if (origin !== base || !writes.has(method)) return false
    const parts = pathname.split('/')
    const operationId = operations.find(operation => operation.method === method && operation.parts.length === parts.length &&
      operation.parts.every((part, index) => part.startsWith('{') || part === parts[index]))?.operationId
    if (!operationId) return false
    const tenantId = pathname.startsWith('/api/platform/v1/tenants/') ? parts[5] : selectedTenant
    observed.push({ operationId, requestId: requestId ?? '', expectsEvents, ...(tenantId && { tenantId }) })
    return true
  }

  return {
    watch(page: Page) {
      page.context().on('response', response => {
        const request = response.request()
        record(request.method().toLowerCase(), response.url(), response.headers()['x-request-id'], response.ok(),
          request.headers()['x-wf-tenant'])
      })
    },
    recordNoChange(method: string, response: APIResponse) {
      expect(record(method, response.url(), response.headers()['x-request-id'], false)).toBe(true)
    },
    async verify(primaryTenant: string) {
      expect(observed.length).toBeGreaterThan(0)
      expect(observed.every(entry => entry.requestId.length > 0)).toBe(true)
      const requestIds = observed.map(entry => entry.requestId)
      expect(new Set(requestIds).size).toBe(requestIds.length)
      const readAudit = () => pool.query(`
        SELECT o.id, o.payload->>'correlationId' AS "requestId", o.type, o.tenant_id AS "tenantId",
          o.payload #>> '{subject,id}' AS "subjectId",
          COALESCE(a.action = o.type AND a.tenant_id IS NOT DISTINCT FROM o.tenant_id
            AND a.actor = o.payload->'actor'
            AND a.subject_type = (o.payload #>> '{subject,type}')
            AND a.subject_id IS NOT DISTINCT FROM (o.payload #>> '{subject,id}')
            AND a.occurred_at = o.occurred_at AND a.data = '{}'::jsonb AND a.ip IS NULL, false) AS recorded
        FROM core.outbox o LEFT JOIN core.audit_log a ON a.source_event_id = o.id
        WHERE o.payload->>'correlationId' = ANY($1::text[]) ORDER BY o.id
      `, [requestIds])
      const events = await readAudit()
      const covered = new Set<string>()
      for (const { operationId, requestId, expectsEvents, tenantId } of observed) {
        const emitted = events.filter(event => event.requestId === requestId)
        if (!expectsEvents) {
          expect(emitted, `${operationId} (${requestId})`).toEqual([])
          continue
        }
        const signature = emitted.map(event => event.type).sort().join('+')
        expect(signatures[operationId], `${operationId} (${requestId})`).toContain(signature)
        covered.add(`${operationId}: ${signature}`)
        const createdTenant = emitted.find(event => event.type === 'tenant.created')?.subjectId
        if (operationId === 'createPlatformTenant') expect(createdTenant).toMatch(/^tnt_/u)
        const scope = platformAudit.has(operationId) ? null : createdTenant ?? tenantId ?? primaryTenant
        expect(emitted.map(event => event.tenantId), `${operationId} scope`).toEqual(emitted.map(() => scope))
      }
      expect(covered).toEqual(new Set(Object.entries(signatures)
        .flatMap(([operationId, variants]) => variants.map(variant => `${operationId}: ${variant}`))))
      await vi.waitFor(async () => {
        expect(await readAudit()).toEqual(events.map(event => ({ ...event, recorded: true })))
      }, { timeout: 20_000, interval: 100 })
    },
  }
}
