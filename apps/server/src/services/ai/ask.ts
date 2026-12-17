import { v } from '@oxog/vld'
import {
  aggregateAnswer, aggregateChartSchema, aggregateQuerySchema, aggregateTitle, askAggregateInputSchema, askAggregateResponseSchema,
  createAggregateModelQuerySchema,
} from '@wrongform/builder-core/query'
import type { AggregateQuery, AskAggregateResponse, QueryField } from '@wrongform/builder-core/query'
import { can, resolveText, WfError } from '@wrongform/kernel'
import type { AiChatRequest, DatabasePools, SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { readFormData, withFormReadScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionAggregateCatalog } from '../submissions/aggregate-catalog.js'
import type { SubmissionAggregateCatalog, SubmissionAggregateScope } from '../submissions/aggregate-catalog.js'
import { CorrectableAggregateOperands, readSubmissionAggregate } from '../submissions/aggregate-compiler.js'
import { readSubmissionPublication } from '../submissions/query-catalog.js'
import { aggregatePeriodSchema, applyAggregatePeriod } from './aggregate-period.js'
import { aggregatePlanVersion } from './aggregate-plan-prompt.js'
import type { AiGatewayScope, createAiGateway } from './gateway.js'
import { sealAggregatePlan } from './pinned-aggregate.js'
import type { AggregatePinKeys } from './pinned-aggregate.js'
import { loadPrompt } from './versioned-prompt.js'

type Json = v.infer<ReturnType<typeof v.json>>
const modelMetric = v.object({
  aggregate: v.enum(['sum', 'avg', 'min', 'max', 'countDistinct', 'count']),
  as: v.string(), field: v.string().exactOptional(),
})
const modelMeasurePlan = v.object({ query: v.object({ metrics: v.array(modelMetric) }) })

function operationFirst(value: Json): Json {
  if (Array.isArray(value)) return value.map(operationFirst)
  if (value === null || typeof value !== 'object') return value
  const shape = v.object({ properties: v.record(v.string(), v.json()), required: v.array(v.string()) }).safeParse(value)
  if (shape.success && Object.hasOwn(shape.data.properties, 'op') && Object.hasOwn(shape.data.properties, 'as')) {
    const { op, ...fields } = shape.data.properties
    if (op === undefined) return value
    return { ...value, properties: { ...fields, aggregate: op }, required: shape.data.required.map(key => key === 'op' ? 'aggregate' : key) }
  }
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, operationFirst(child)]))
}

function normalizeModelMeasurePlan(payload: unknown) {
  const shape = v.record(v.string(), v.json()).safeParse(payload)
  const measures = modelMeasurePlan.safeParse(payload)
  if (!shape.success || !measures.success) return payload
  const query = v.record(v.string(), v.json()).parse(shape.data.query)
  const metrics = measures.data.query.metrics.map(({ aggregate, ...metric }) => ({ ...metric, op: aggregate }))
  const { calendar, ...plan } = shape.data
  if (Object.hasOwn(plan, 'period')) return payload
  return { ...plan, ...(calendar !== null && calendar !== undefined && { period: calendar }), query: { ...query, metrics } }
}

type Gateway = Pick<ReturnType<typeof createAiGateway>, 'chat'>
type AskKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
type Values = NonNullable<AiChatRequest['responseData']>['values']
type Column = AskAggregateResponse['columns'][number]

const planPresentation = { chart: aggregateChartSchema, title: aggregateTitle }
const planPeriod = aggregatePeriodSchema.exactOptional()
const planSchema = v.strictObject({
  mode: v.enum(['summary', 'breakdown']), period: planPeriod, query: aggregateQuerySchema, ...planPresentation,
}).refine(({ mode, query }) => (mode === 'breakdown') === Boolean(query.groupBy?.length), 'Choose a result mode consistent with the dimensions.')
const answerSchema = v.strictObject({ answer: aggregateAnswer })
const jsonSchema = v.record(v.string(), v.json())
const maxInputBytes = 65_536
const maxOutputBytes = 32_768
const builtInLabels = new Map<QueryField, { en: string; tr: string }>([
  ['status', { en: 'Status', tr: 'Durum' }],
  ['createdAt', { en: 'Submitted', tr: 'Gönderim tarihi' }],
  ['updatedAt', { en: 'Updated', tr: 'Güncelleme tarihi' }],
])

class InvalidAggregatePlan extends WfError {
  constructor() { super('ai.provider_failed', 'The AI provider returned an invalid aggregate result') }
}

const planCorrections = {
  schema: 'Return a single JSON object matching the plan schema. Select one result mode, an allowed chart, and a title. Use a calendar period or a submitted-date filter, and only fields in the current catalog. With a calendar period, never add a createdAt filter.',
  operands: 'Match each operation and value to its catalog field. Use a bucket for dates grouped by a calendar unit and omit buckets for categories. Use numeric fields for sum, average, minimum, and maximum. Use exact stored category values and UTC ISO timestamps for submitted or updated dates.',
} as const
type PlanCorrection = keyof typeof planCorrections

async function requestStructured<T>(gateway: Gateway, scope: AiGatewayScope, stage: 'plan' | 'answer',
  schema: v.Schema<T, unknown, unknown>, values: Values, signal: AbortSignal, correction?: PlanCorrection,
  outputSchema: v.Schema<unknown, unknown, unknown> = schema, planVersion: 6 | 7 = 6): Promise<T> {
  if (Buffer.byteLength(JSON.stringify(values)) > maxInputBytes) {
    throw new WfError('validation.ai_aggregate_context', stage === 'plan'
      ? 'The form has too much field metadata for the model' : 'The aggregate result is too large. Ask a narrower question.')
  }
  const version = stage === 'plan' ? planVersion : 1
  const prompt = await loadPrompt(new URL(`./prompts/data.ask/${stage}/${version}.md`, import.meta.url), 'data.ask', version)
  const providerSchema = jsonSchema.parse(outputSchema.toJSONSchema())
  const format = stage === 'plan' ? jsonSchema.parse(operationFirst(providerSchema)) : providerSchema
  const stream = gateway.chat({ ...scope, prompt: { id: `${prompt.id}.${stage}`, version: prompt.version } }, {
    feature: 'data.ask', messages: [{ role: 'system', content: prompt.text },
      ...(correction ? [{ role: 'user' as const, content: planCorrections[correction] }] : [])], responseData: { values, sensitive: [] },
    responseFormat: { type: 'json_schema', schema: format },
    maxOutputTokens: stage === 'plan' ? 1_800 : 800, stream: false, signal,
  })
  const fragments: string[] = []
  let size = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      size += Buffer.byteLength(chunk.delta)
      if (size > maxOutputBytes) throw new WfError('ai.provider_failed', 'The AI provider returned too much data')
      fragments.push(chunk.delta)
    } else if (chunk.type === 'done') {
      try {
        const payload: unknown = JSON.parse(fragments.join(''))
        return schema.parse(stage === 'plan' ? normalizeModelMeasurePlan(payload) : payload)
      } catch {
        if (stage === 'plan') throw new InvalidAggregatePlan()
        throw new WfError('ai.provider_failed', 'The AI provider returned an invalid aggregate result')
      }
    } else if (chunk.type === 'toolCall') {
      throw new WfError('ai.provider_failed', 'The AI provider returned an unexpected tool call')
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not complete the request')
}

async function authorizedForm(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, formId: string,
  previous?: SubmissionAggregateScope & { readonly placement: string }) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
  const { workspaceId, currentVersionId } = await loadForm(tx, scope, formId, 'submissions:read', false, authority)
  const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1', [scope.tenantId])
  const placement = v.string().parse(tenant?.db_target)
  if (previous && (previous.workspaceId !== workspaceId || previous.versionId !== currentVersionId || previous.placement !== placement)) {
    throw new WfError('conflict.stale', 'The published form has changed. Ask the question again.')
  }
  if (!currentVersionId) throw new WfError('conflict.form_unpublished', 'Publish the form before asking about its responses')
  return { tenantId: scope.tenantId, workspaceId, formId, versionId: currentVersionId, placement }
}

async function publishedCatalog(tx: SqlExecutor, authority: SqlExecutor, kernel: AskKernel,
  form: SubmissionAggregateScope & { versionId: string }, locale: string) {
  const installations = tx === authority ? undefined : await effectivePluginInstallations(authority, form.tenantId)
  const { schema, fields } = await readSubmissionPublication(tx, kernel, form.tenantId, form.formId, form.versionId, installations)
  return { catalog: submissionAggregateCatalog(schema, fields, locale), fallback: schema.settings.defaultLocale }
}

function label(catalog: SubmissionAggregateCatalog, field: QueryField, locale: string, fallback: string) {
  const entry = catalog.get(field)
  if (entry?.column.storage === 'value') return resolveText(entry.column.label, locale, fallback) || entry.column.key
  const builtIn = builtInLabels.get(field)
  return (locale.toLowerCase().startsWith('tr') ? builtIn?.tr : builtIn?.en) ?? field
}

function columns(query: AggregateQuery, catalog: SubmissionAggregateCatalog, locale: string, fallback: string): Column[] {
  return [
    ...(query.groupBy ?? []).map(({ field }) => ({ key: field, label: label(catalog, field, locale, fallback), role: 'dimension' as const })),
    ...query.metrics.map(({ as }) => ({ key: as, label: as, role: 'metric' as const })),
  ]
}

export async function readPinnedAggregate(tx: SqlExecutor, authority: SqlExecutor, kernel: AskKernel,
  form: SubmissionAggregateScope & { versionId: string }, locale: string, query: AggregateQuery) {
  const { catalog, fallback } = await publishedCatalog(tx, authority, kernel, form, locale)
  const result = await readSubmissionAggregate(tx, form, catalog, query)
  return { ...result, columns: columns(query, catalog, locale, fallback) }
}

export function createAskAggregateRoute(kernel: AskKernel, gateway: Gateway, database?: Pick<DatabasePools, 'withTenantReplica'>,
  content?: Pick<TenantContentReader, 'read'>, pinKeys?: AggregatePinKeys): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/ai/ask', method: 'post', operationId: 'askFormAggregate',
    summary: 'Ask about aggregate form responses', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: askAggregateInputSchema, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Answer and a protected aggregate table', schema: askAggregateResponseSchema } },
  }, async ({ request, params }, { question }) => {
    const formId = formIdSchema.parse(params.id)
    const { scope, form, catalog, fallback } = await withScope(async (tx, scope, authority) => {
      const form = await authorizedForm(tx, authority, scope, formId)
      return { form, scope, ...await publishedCatalog(tx, authority, kernel, form, scope.locale) }
    })
    const { locale } = scope
    const calendar = { date: scope.now.toISOString().slice(0, 10), year: scope.now.getUTCFullYear(), timeZone: 'UTC' }
    function planContext(source: SubmissionAggregateCatalog, languageFallback: string) {
      const fields = [...source].map(([field, { column: { kind }, choices }]) => ({
        field, kind, label: label(source, field, locale, languageFallback), numericMeasures: kind === 'number',
        ...(kind === 'date' || kind === 'timestamp' ? { grouping: 'calendar' } :
          kind === 'boolean' || choices ? { grouping: 'category' } : {}),
        ...(choices && { options: [...choices].map(([value, label]) => ({ value, label })) }),
      }))
      function keys(include: (item: (typeof fields)[number]) => boolean): [QueryField, ...QueryField[]] | undefined {
        const [first, ...rest] = fields.filter(include).map(({ field }) => field)
        if (first) return [first, ...rest]
      }
      const allowed = keys(() => true)
      const dates = keys(item => item.grouping === 'calendar')
      if (!allowed || !dates) throw new WfError('internal.aggregate_catalog', 'The aggregate catalog is missing submission dates')
      const numbers = keys(item => item.numericMeasures)
      const categories = keys(item => item.grouping === 'category')
      const operands = { fields: allowed, dates, ...(numbers && { numbers }), ...(categories && { categories }), countRowsOnly: true }
      const otherFilters = keys(item => item.field !== 'createdAt')
      if (!otherFilters) throw new WfError('internal.aggregate_catalog', 'The aggregate catalog is missing the other filter fields')
      const summaryQuery = createAggregateModelQuerySchema({ ...operands, layout: 'summary' })
      const breakdownQuery = createAggregateModelQuerySchema({ ...operands, layout: 'breakdown' })
      const calendarSummary = createAggregateModelQuerySchema({ ...operands, layout: 'summary', filterFields: otherFilters })
      const calendarBreakdown = createAggregateModelQuerySchema({ ...operands, layout: 'breakdown', filterFields: otherFilters })
      const schema = v.union([
        v.strictObject({ mode: v.literal('summary'), calendar: v.null(), query: summaryQuery, ...planPresentation }),
        v.strictObject({ mode: v.literal('breakdown'), calendar: v.null(), query: breakdownQuery, ...planPresentation }),
        v.strictObject({ mode: v.literal('summary'), calendar: aggregatePeriodSchema, query: calendarSummary, ...planPresentation }),
        v.strictObject({ mode: v.literal('breakdown'), calendar: aggregatePeriodSchema, query: calendarBreakdown, ...planPresentation }),
      ])
      const version = aggregatePlanVersion(question, source.get('status')?.choices)
      return { values: { question, locale, fields, calendar }, schema, version }
    }
    async function readPlan({ values, schema, version }: ReturnType<typeof planContext>, correction?: PlanCorrection) {
      const plan = await requestStructured(gateway, scope, 'plan', planSchema, values, request.signal, correction, schema, version)
      const { chart, title } = plan
      const query = plan.period ? applyAggregatePeriod(plan.query, plan.period, calendar.year) : plan.query
      if (!query) throw new InvalidAggregatePlan()
      const table = await withScope(async (tx, current, authority) => {
        request.signal.throwIfAborted()
        const currentForm = await authorizedForm(tx, authority, current, formId, form)
        const publication = await publishedCatalog(tx, authority, kernel, currentForm, locale)
        const result = await readFormData(tx === authority ? database : undefined, tx, current.tenantId,
          sql => readSubmissionAggregate(sql, currentForm, publication.catalog, query))
        return { ...result, columns: columns(query, publication.catalog, locale, publication.fallback) }
      })
      return { chart, title, table, query }
    }
    const { chart, title, table, query } = await readPlan(planContext(catalog, fallback)).catch(async (error: unknown) => {
      const correction = error instanceof InvalidAggregatePlan ? 'schema'
        : error instanceof CorrectableAggregateOperands ? 'operands' : undefined
      if (!correction) throw error
      request.signal.throwIfAborted()
      const publication = await withScope(async (tx, current, authority) => {
        const currentForm = await authorizedForm(tx, authority, current, formId, form)
        return publishedCatalog(tx, authority, kernel, currentForm, locale)
      })
      return readPlan(planContext(publication.catalog, publication.fallback), correction)
    })
    const { answer } = await requestStructured(gateway, scope, 'answer', answerSchema,
      { question, locale, table }, request.signal)
    const pin = await withScope(async (tx, current, authority) => {
      const { workspaceId, versionId } = await authorizedForm(tx, authority, current, formId, form)
      if (pinKeys && current.actor.kind === 'user' && can(current.permissions, 'analytics:manage') &&
        can(current.permissions, 'analytics:read', { workspaceId })) {
        const analytics = (await effectivePluginInstallations(authority, current.tenantId)).get('analytics')
        if (analytics && kernel.isCurrentPlugin?.('analytics', analytics.candidate)) {
          return sealAggregatePlan(pinKeys, current.tenantId, formId, { question, query, chart, title, workspaceId, versionId, ownerId: current.actor.id })
        }
      }
    })
    request.signal.throwIfAborted()
    return jsonResponse(askAggregateResponseSchema.parse({ title, chart, answer, ...table, ...(pin && { pin }) }), 200, { 'Cache-Control': 'no-store' })
  })
}
