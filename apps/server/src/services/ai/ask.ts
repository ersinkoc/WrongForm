import { v } from '@oxog/vld'
import {
  aggregateAnswer, aggregateChartSchema, aggregateQuerySchema, aggregateTitle, askAggregateInputSchema, askAggregateResponseSchema,
  createAggregateModelQuerySchema,
} from '@wrongform/builder-core/query'
import type { AggregateQuery, AskAggregateResponse, QueryField } from '@wrongform/builder-core/query'
import { can, resolveText, WfError } from '@wrongform/kernel'
import type { AiChatRequest, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { submissionAggregateCatalog } from '../submissions/aggregate-catalog.js'
import type { SubmissionAggregateCatalog, SubmissionAggregateScope } from '../submissions/aggregate-catalog.js'
import { CorrectableAggregateOperands, readSubmissionAggregate } from '../submissions/aggregate-compiler.js'
import { readSubmissionPublication } from '../submissions/query-catalog.js'
import { aggregatePeriodSchema, applyAggregatePeriod } from './aggregate-period.js'
import type { AiGatewayScope, createAiGateway } from './gateway.js'
import { loadPrompt } from './versioned-prompt.js'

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
  schema: 'Return a single JSON object matching the plan schema. Select one result mode, an allowed chart, and a title. Use one period or a submitted-date filter and only fields in the current catalog.',
  operands: 'Match each operation and value to its catalog field. Use a bucket for dates grouped by a calendar unit and omit buckets for categories. Use numeric fields for sum, average, minimum, and maximum. Use exact stored category values and UTC ISO timestamps for submitted or updated dates.',
} as const
type PlanCorrection = keyof typeof planCorrections

async function requestStructured<T>(gateway: Gateway, scope: AiGatewayScope, stage: 'plan' | 'answer',
  schema: v.Schema<T, unknown, unknown>, values: Values, signal: AbortSignal, correction?: PlanCorrection,
  outputSchema: v.Schema<unknown, unknown, unknown> = schema): Promise<T> {
  if (Buffer.byteLength(JSON.stringify(values)) > maxInputBytes) {
    throw new WfError('validation.ai_aggregate_context', stage === 'plan'
      ? 'The form has too much field metadata for the model' : 'The aggregate result is too large. Ask a narrower question.')
  }
  const version = stage === 'plan' ? 5 : 1
  const prompt = await loadPrompt(new URL(`./prompts/data.ask/${stage}/${version}.md`, import.meta.url), 'data.ask', version)
  const stream = gateway.chat({ ...scope, prompt: { id: `${prompt.id}.${stage}`, version: prompt.version } }, {
    feature: 'data.ask', messages: [{ role: 'system', content: prompt.text },
      ...(correction ? [{ role: 'user' as const, content: planCorrections[correction] }] : [])], responseData: { values, sensitive: [] },
    responseFormat: { type: 'json_schema', schema: jsonSchema.parse(outputSchema.toJSONSchema()) },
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
      try { return schema.parse(JSON.parse(fragments.join(''))) } catch {
        if (stage === 'plan') throw new InvalidAggregatePlan()
        throw new WfError('ai.provider_failed', 'The AI provider returned an invalid aggregate result')
      }
    } else if (chunk.type === 'toolCall') {
      throw new WfError('ai.provider_failed', 'The AI provider returned an unexpected tool call')
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not complete the request')
}

async function authorizedForm(tx: SqlExecutor, scope: FormScope, formId: string, previous?: SubmissionAggregateScope) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
  const { workspaceId, currentVersionId } = await loadForm(tx, scope, formId, 'submissions:read')
  if (previous && (previous.workspaceId !== workspaceId || previous.versionId !== currentVersionId)) {
    throw new WfError('conflict.stale', 'The published form has changed. Ask the question again.')
  }
  if (!currentVersionId) throw new WfError('conflict.form_unpublished', 'Publish the form before asking about its responses')
  return { tenantId: scope.tenantId, workspaceId, formId, versionId: currentVersionId }
}

async function publishedCatalog(tx: SqlExecutor, kernel: AskKernel, form: SubmissionAggregateScope & { versionId: string }, locale: string) {
  const { schema, fields } = await readSubmissionPublication(tx, kernel, form.tenantId, form.formId, form.versionId)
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

export function createAskAggregateRoute(kernel: AskKernel, gateway: Gateway): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/ai/ask', method: 'post', operationId: 'askFormAggregate',
    summary: 'Ask about aggregate form responses', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: askAggregateInputSchema, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Answer and a protected aggregate table', schema: askAggregateResponseSchema } },
  }, async ({ request, params }, { question }) => {
    const formId = formIdSchema.parse(params.id)
    const { scope, form, catalog, fallback } = await withScope(async (tx, scope) => {
      const form = await authorizedForm(tx, scope, formId)
      return { form, scope, ...await publishedCatalog(tx, kernel, form, scope.locale) }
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
      const operands = { fields: allowed, dates, ...(numbers && { numbers }), ...(categories && { categories }) }
      const schema = v.union([
        v.strictObject({ mode: v.literal('summary'), period: planPeriod,
          query: createAggregateModelQuerySchema({ ...operands, layout: 'summary' }), ...planPresentation }),
        v.strictObject({ mode: v.literal('breakdown'), period: planPeriod,
          query: createAggregateModelQuerySchema({ ...operands, layout: 'breakdown' }), ...planPresentation }),
      ])
      return { values: { question, locale, fields, calendar }, schema }
    }
    async function readPlan({ values, schema }: ReturnType<typeof planContext>, correction?: PlanCorrection) {
      const plan = await requestStructured(gateway, scope, 'plan', planSchema, values, request.signal, correction, schema)
      const { chart, title } = plan
      const query = plan.period ? applyAggregatePeriod(plan.query, plan.period, calendar.year) : plan.query
      if (!query) throw new InvalidAggregatePlan()
      const table = await withScope(async (tx, current) => {
        request.signal.throwIfAborted()
        const currentForm = await authorizedForm(tx, current, formId, form)
        const publication = await publishedCatalog(tx, kernel, currentForm, locale)
        const result = await readSubmissionAggregate(tx, currentForm, publication.catalog, query)
        return { ...result, columns: columns(query, publication.catalog, locale, publication.fallback) }
      })
      return { chart, title, table }
    }
    const { chart, title, table } = await readPlan(planContext(catalog, fallback)).catch(async (error: unknown) => {
      const correction = error instanceof InvalidAggregatePlan ? 'schema'
        : error instanceof CorrectableAggregateOperands ? 'operands' : undefined
      if (!correction) throw error
      request.signal.throwIfAborted()
      const publication = await withScope(async (tx, current) => {
        const currentForm = await authorizedForm(tx, current, formId, form)
        return publishedCatalog(tx, kernel, currentForm, locale)
      })
      return readPlan(planContext(publication.catalog, publication.fallback), correction)
    })
    const { answer } = await requestStructured(gateway, scope, 'answer', answerSchema,
      { question, locale, table }, request.signal)
    await withScope(async (tx, current) => authorizedForm(tx, current, formId, form))
    request.signal.throwIfAborted()
    return jsonResponse(askAggregateResponseSchema.parse({ title, chart, answer, ...table }), 200, { 'Cache-Control': 'no-store' })
  })
}
