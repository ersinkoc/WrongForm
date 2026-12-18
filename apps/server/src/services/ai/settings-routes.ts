import { v } from '@oxog/vld'
import { aiFeatures, aiFeatureSchema, aiPrivacySettingsSchema, aiTranslationGlossarySchema, aiUsageGroupSchema, aiUsageMonthSchema, aiUsageReportSchema, lockTenantPluginCatalog, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { aiConnectionSchema, aiProviderName, aiProviderSummary, aiQuotaSnapshot, aiSelectionSchema, aiSettingsPatch, aiSettingsSchema, storedAiSelectionSchema } from '../../api/schemas/tenant-ai.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { noStore, storedLimits } from '../tenancy/platform-records.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { withAiCancellation } from './cancellation.js'
import { aiFallbackTarget, aiTargetForFeature, resolveTenantProvider } from './tenant-ai.js'
import { readAiUsageReport } from './usage-report.js'

const settingsPath = '/api/v1/ai/settings'
const settingsRow = v.strictObject({ settings: v.record(v.string(), v.unknown()), revision: v.string().regex(/^[1-9]\d{0,18}$/u) })
const glossarySettings = v.object({ glossary: aiTranslationGlossarySchema.exactOptional() })
const quotaRow = v.strictObject({ limits: storedLimits, usedTokens: v.string().regex(/^\d+$/u) })
const providerRow = v.strictObject({
  pluginId: v.string(), version: v.string(), name: v.record(v.string(), v.string()), active: v.boolean(),
  declaresKey: v.boolean(), hasKey: v.boolean(),
})
type ProviderCatalog = WrongformKernel['registries']['aiProviders']
type SettingsKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'secrets' | 'configurations'>

async function readUsage(sql: SqlExecutor, tenantId: string, period: string) {
  const [row] = await sql.query(`
    SELECT p.limits, COALESCE(u.value, 0)::text AS "usedTokens"
    FROM core.tenants t JOIN core.plans p ON p.id = t.plan_id
    LEFT JOIN core.usage_counters u ON u.tenant_id = t.id AND u.period = $2 AND u.metric = 'ai_tokens'
    WHERE t.id = $1 AND t.status = 'active'
  `, [tenantId, period])
  if (!row) throw new WfError('tenant.not_found', 'The organization was not found')
  const { limits, usedTokens } = quotaRow.parse(row)
  return aiQuotaSnapshot.parse({ period, usedTokens, limit: limits.aiTokensPerMonth })
}

async function providersForTenant(sql: SqlExecutor, tenantId: string, registry: ProviderCatalog) {
  const entries = registry.list().filter(entry => aiProviderName.safeParse(entry.fullName).success)
  const plugins = [...new Set(entries.map(entry => entry.pluginId))]
  if (plugins.length === 0) return []
  const rows = await sql.query(`
    SELECT p.id AS "pluginId", p.version, p.display_name AS name, e.plugin_id IS NOT NULL AS active,
      EXISTS (SELECT 1 FROM jsonb_array_elements(p.secrets) d WHERE d->>'name' = 'api-key') AS "declaresKey",
      EXISTS (SELECT 1 FROM core.secrets s WHERE s.tenant_id = $1 AND s.owner = p.id AND s.name = 'api-key') AS "hasKey"
    FROM core.tenant_plugin_catalog p LEFT JOIN core.effective_tenant_plugins($1) e ON e.plugin_id = p.id
    WHERE p.id = ANY($2::text[]) AND p.status = 'installed'
  `, [tenantId, plugins])
  const installed = new Map(v.array(providerRow).parse(rows).map(row => [row.pluginId, row]))
  return entries.flatMap(entry => {
    const current = installed.get(entry.pluginId)
    if (!current) return []
    const { pluginId, name, active, declaresKey, hasKey, version } = current
    return [{
      version,
      summary: aiProviderSummary.parse({
        id: entry.fullName, pluginId, name, active,
        key: !declaresKey ? 'unavailable' : hasKey ? 'set' : 'missing',
      }),
    }]
  }).sort((a, b) => a.summary.id.localeCompare(b.summary.id, 'en'))
}

async function readSelection(sql: SqlExecutor, tenantId: string) {
  const [row] = await sql.query(`SELECT settings, ${revisionColumn} FROM core.tenants WHERE id = $1`, [tenantId])
  if (!row) throw new WfError('tenant.not_found', 'The organization was not found')
  const { settings, revision } = settingsRow.parse(row)
  const parsed = storedAiSelectionSchema.safeParse(settings.ai)
  const { glossary: configuredGlossary, ...selection } = parsed.data ?? {}
  const glossary = configuredGlossary ?? glossarySettings.safeParse(settings.ai).data?.glossary
  const privacy = aiPrivacySettingsSchema.safeParse(settings.aiPrivacy).data
  return { selection: parsed.success ? aiSelectionSchema.parse(selection) : null, glossary, privacy, tag: recordTag(['tenant-ai', tenantId, revision]) }
}

const response = { 200: { description: 'Organization AI settings', schema: aiSettingsSchema, headers: etagHeader } }

export function createAiSettingsRoutes(kernel: SettingsKernel): readonly HttpRoute[] {
  const { read } = tenantManagement(kernel, 'tenant:read')
  const { mutate, read: readConnection } = tenantManagement(kernel, 'tenant:manage', 'session')
  const registry = kernel.registries.aiProviders

  async function getSettings(sql: SqlExecutor, tenantId: string, now: Date) {
    const { selection, tag, glossary, privacy } = await readSelection(sql, tenantId)
    const providers = (await providersForTenant(sql, tenantId, registry)).map(item => item.summary)
    const usage = await readUsage(sql, tenantId, now.toISOString().slice(0, 7))
    return jsonResponse({ selection, providers, usage, ...(privacy && { privacy }), ...(glossary && { glossary }) }, 200, { ...noStore, ETag: tag })
  }

  return [{
    path: settingsPath, method: 'get', operationId: 'getAiSettings', summary: 'Read organization AI settings',
    authentication: 'required', responses: response,
    async handler() { return read((tx, { tenantId, now }) => getSettings(tx, tenantId, now)) },
  }, jsonBodyRoute({
    path: settingsPath, method: 'patch', operationId: 'updateAiSettings', summary: 'Set the active organization AI model',
    authentication: 'required', parameters: [ifMatch], body: aiSettingsPatch, maxBodyBytes: 196_608, responses: response,
  }, async ({ request }, { selection, apiKey, privacy, glossary }) => {
    return mutate(async (tx, { tenantId, now }, permissions) => {
      if (apiKey !== undefined && !permissions.has('plugins:manage')) {
        throw new WfError('auth.forbidden', 'Plugin management permission is required to store a provider key')
      }
      await lockTenantPluginCatalog(tx)
      const current = await readSelection(tx, tenantId)
      checkRevision(request, current.tag)
      let next: v.infer<typeof aiSelectionSchema> | null = null
      if (selection) {
        const { fallback: requestedFallback, fallbackModel, perFeature: featureTargets, ...primary } = selection
        const perFeature = featureTargets ?? current.selection?.perFeature
        const fallback = requestedFallback === undefined ? current.selection?.fallback : requestedFallback
        next = {
          ...primary, ...(requestedFallback === undefined && !fallback && fallbackModel && { fallbackModel }),
          ...(perFeature !== undefined && { perFeature }), ...(fallback && { fallback }),
        }
      }
      if (next !== null) {
        const available = (await providersForTenant(tx, tenantId, registry)).filter(item => item.summary.active)
        const provider = available.find(item => item.summary.id === next.provider)
        const activeNames = new Set(available.map(item => item.summary.id))
        const needsActivation = aiFeatures.some(feature => {
          const target = next.perFeature?.[feature]
          return target !== undefined && !activeNames.has(target.provider)
        })
        if (!provider || needsActivation || next.fallback && !activeNames.has(next.fallback.provider)) {
          throw new WfError('conflict.ai_provider_unavailable', 'Activate every selected AI provider')
        }
        if (apiKey !== undefined) {
          if (provider.summary.key === 'unavailable') throw new WfError('secret.not_found', 'The provider has no declared key')
          if (!kernel.secrets) throw new WfError('plugin.unavailable', 'The secret store is unavailable')
          const { pluginId } = provider.summary
          await kernel.secrets.putWithin(tx, { tenantId, owner: pluginId, name: 'api-key' }, apiKey)
          await tx.emit('plugin.secret_updated', { pluginId, version: provider.version }, { subject: { type: 'plugin', id: pluginId } })
        }
      }
      const nextPrivacy = privacy && { ...current.privacy, ...privacy }
      const changedPrivacy = nextPrivacy && (nextPrivacy.requireLocalForSubmissionData !== current.privacy?.requireLocalForSubmissionData
        || nextPrivacy.piiPolicy !== current.privacy?.piiPolicy) ? nextPrivacy : undefined
      const nextGlossary = glossary ?? current.glossary
      const changed = changedPrivacy !== undefined || JSON.stringify(current.selection) !== JSON.stringify(next)
        || JSON.stringify(current.glossary) !== JSON.stringify(nextGlossary)
      const stored = next || nextGlossary ? { ...next, ...(nextGlossary && { glossary: nextGlossary }) } : null
      if (changed || apiKey !== undefined) {
        await tx.query(`
          UPDATE core.tenants SET settings = (CASE WHEN $2::text IS NULL THEN settings - 'ai'
            ELSE settings || jsonb_build_object('ai', $2::text::jsonb) END) || $3::text::jsonb, updated_at = clock_timestamp()
          WHERE id = $1
        `, [tenantId, stored === null ? null : JSON.stringify(stored), JSON.stringify(changedPrivacy ? { aiPrivacy: changedPrivacy } : {})])
      }
      if (changed) {
        await tx.emit('tenant.ai_settings_updated', {
          provider: selection?.provider ?? null, model: selection?.model ?? null,
          ...changedPrivacy,
        },
          { subject: { type: 'tenant', id: tenantId } })
      }
      return getSettings(tx, tenantId, now)
    })
  }), {
    path: '/api/v1/ai/connection', method: 'post', operationId: 'testAiConnection', summary: 'Test the active model connection',
    authentication: 'required', parameters: [
      { in: 'query', name: 'feature', required: false, schema: aiFeatureSchema, repetition: 'handler' },
      { in: 'query', name: 'target', required: false, schema: v.literal('fallback'), repetition: 'handler' },
    ], responses: {
      200: { description: 'Available provider models', schema: aiConnectionSchema },
      429: { description: 'Organization AI connection check budget exhausted', headers: { 'Retry-After': v.string() } },
      502: { description: 'Provider connection failed' },
    },
    async handler({ request, consumeRateLimit }) {
      const current = await readConnection(async (tx, { tenantId }) => ({
        tenantId, ...(await readSelection(tx, tenantId)),
      }))
      const { selection, tenantId } = current
      if (!selection) throw new WfError('conflict.ai_provider_unavailable', 'Choose an active provider before testing the connection')
      const { searchParams } = new URL(request.url)
      const features = searchParams.getAll('feature')
      const targets = searchParams.getAll('target')
      const feature = features.length ? aiFeatureSchema.safeParse(features[0]) : undefined
      if (features.length > 1 || feature?.success === false) throw new WfError('validation.ai_feature', 'Choose one supported AI feature')
      if (targets.length && (targets.length !== 1 || targets[0] !== 'fallback' || features.length)) {
        throw new WfError('validation.ai_target', 'Specify either the fallback target or an AI feature')
      }
      const target = targets.length ? aiFallbackTarget(selection, selection.provider) : aiTargetForFeature(selection, feature?.data)
      if (!target) throw new WfError('conflict.ai_provider_unavailable', 'Choose a fallback model before testing the connection')
      const resolved = await resolveTenantProvider(kernel, tenantId, target.provider)
      if (!resolved) throw new WfError('conflict.ai_provider_unavailable', 'The selected provider is unavailable')
      const config = resolved.entry.configSchema.safeParse(resolved.configuration)
      if (!config.success) throw new WfError('validation.ai_configuration', 'Complete the provider configuration before testing the connection')
      await consumeRateLimit({ namespace: 'ai-settings-connection', subject: tenantId, limit: 12, windowMs: 60_000 })
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)])
      try {
        const models = await withAiCancellation(signal, () => resolved.entry.listModels(config.data, signal))
        const result = aiConnectionSchema.parse({ models, selectedModelAvailable: models.some(model => model.id === target.model) })
        return jsonResponse(result, 200, noStore)
      } catch {
        throw new WfError('ai.connection_failed', 'The provider connection could not be verified')
      }
    },
  }, {
    path: '/api/v1/ai/usage', method: 'get', operationId: 'getAiUsage', summary: 'Read monthly organization AI usage',
    authentication: 'required', responses: { 200: { description: 'Monthly AI token usage', schema: aiQuotaSnapshot } },
    async handler() {
      const usage = await read((tx, { tenantId, now }) => readUsage(tx, tenantId, now.toISOString().slice(0, 7)))
      return jsonResponse(usage, 200, noStore)
    },
  }, {
    path: '/api/v1/ai/usage/report', method: 'get', operationId: 'getAiUsageReport', summary: 'Read the organization AI usage report',
    authentication: 'required', parameters: [
      { in: 'query', name: 'period', required: false, schema: aiUsageMonthSchema },
      { in: 'query', name: 'group', required: false, schema: aiUsageGroupSchema },
    ],
    responses: { 200: { description: 'Settled AI usage and the selected breakdown', schema: aiUsageReportSchema } },
    async handler({ request }) {
      const { searchParams } = new URL(request.url)
      const group = aiUsageGroupSchema.parse(searchParams.get('group') ?? 'feature')
      const period = searchParams.get('period')
      const report = await read((tx, { tenantId, now }) => readAiUsageReport(tx, tenantId, period ?? now.toISOString().slice(0, 7), group))
      return jsonResponse(report, 200, noStore)
    },
  }]
}
