import { v } from '@oxog/vld'
import { builderAiEventSchema } from '@wrongform/builder-core'
import type { BuilderAiEvent } from '@wrongform/builder-core'
import { aiSettingsSchema } from '../../src/api/schemas/tenant-ai.js'
import { aiFallbackTarget, aiTargetForFeature } from '../../src/services/ai/tenant-ai.js'
import { evaluateCase, summarizeCases } from './report.js'
import type { BuilderEvalCase, CaseResult } from './report.js'

const nonempty = v.string().trim().min(1)
const configuration = v.strictObject({
  origin: nonempty, tenant: nonempty, workspace: nonempty, key: nonempty,
})
const thresholds = { firstRate: 0.8, withinThreeRate: 0.95 }
const parallelRequests = 3
const timeoutMs = 125_000

type ReferenceResult =
  | { readonly status: 'not_configured' }
  | { readonly status: 'unavailable'; readonly reason: 'invalid_configuration' | 'provider_unavailable' | 'selection_changed' | 'requests_failed' }
  | { readonly status: 'measured'; readonly provider: string; readonly model: string; readonly thresholdsMet: boolean;
      readonly scores: ReturnType<typeof summarizeCases> }

function parseOrigin(value: string) {
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Invalid configured evaluation origin')
  }
  return url.origin
}

async function* readReferenceEvents(response: Response): AsyncGenerator<BuilderAiEvent> {
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    if (response.body) await response.body.cancel()
    throw new Error('The reference request did not open an event stream')
  }
  const stream = await response.text()
  for (const frame of stream.trimEnd().split(/\r?\n\r?\n/u)) {
    const [event, data, extra] = frame.split(/\r?\n/u)
    if (!event?.startsWith('event: ') || !data?.startsWith('data: ') || extra !== undefined) {
      throw new Error('Invalid evaluation stream')
    }
    const raw: unknown = JSON.parse(data.slice('data: '.length))
    const parsed = builderAiEventSchema.parse(raw)
    if (parsed.type !== event.slice('event: '.length)) throw new Error('Mismatched event name')
    yield parsed
  }
}

export async function evaluateReference(cases: readonly BuilderEvalCase[], env: Readonly<Record<string, string | undefined>>,
  request: typeof fetch = globalThis.fetch): Promise<ReferenceResult> {
  const raw = { origin: env.WRONGFORM_AI_EVAL_ORIGIN, tenant: env.WRONGFORM_AI_EVAL_TENANT,
    workspace: env.WRONGFORM_AI_EVAL_WORKSPACE, key: env.WRONGFORM_AI_EVAL_KEY }
  if (Object.values(raw).every(value => !value?.trim())) return { status: 'not_configured' }
  const parsed = configuration.safeParse(raw)
  if (!parsed.success) return { status: 'unavailable', reason: 'invalid_configuration' }
  const { tenant, workspace, key } = parsed.data
  let origin: string
  try { origin = parseOrigin(parsed.data.origin) }
  catch { return { status: 'unavailable', reason: 'invalid_configuration' } }

  function send(path: string, input?: object) {
    return request(origin + path, {
      method: input ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${key}`, 'X-WF-Tenant': tenant,
        ...(input ? { Accept: 'text/event-stream', 'Content-Type': 'application/json' } : { Accept: 'application/json' }) },
      ...(input && { body: JSON.stringify(input) }),
    })
  }
  async function selectedModel() {
    try {
      const response = await send('/api/v1/ai/settings')
      if (!response.ok) return
      const settings = aiSettingsSchema.safeParse(await response.json())
      if (!settings.success) return
      const selection = settings.data.selection
      if (!selection) return
      const target = aiTargetForFeature(selection, 'builder.generate')
      if (aiFallbackTarget(selection, target.provider)) return
      if (settings.data.providers.some(provider => provider.id === target.provider && provider.active && provider.key !== 'missing')) return target
    } catch { return undefined }
  }

  async function* events(item: BuilderEvalCase) {
    const response = await send('/api/v1/ai/builder/generate', {
      prompt: item.prompt, locale: item.locale, mode: item.mode, workspaceId: workspace,
    })
    yield* readReferenceEvents(response)
  }

  const model = await selectedModel()
  if (!model) return { status: 'unavailable', reason: 'provider_unavailable' }
  const results: CaseResult[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(cases.length, parallelRequests) }, async () => {
    for (;;) {
      const index = next++
      const item = cases[index]
      if (!item) return
      results[index] = await evaluateCase(item, events(item))
    }
  }))
  const finalSelection = await selectedModel()
  if (finalSelection?.provider !== model.provider || finalSelection.model !== model.model) {
    return { status: 'unavailable', reason: 'selection_changed' }
  }
  if (results.every(item => item.result === 'unavailable')) return { status: 'unavailable', reason: 'requests_failed' }
  const scores = summarizeCases(results)
  return { status: 'measured', provider: model.provider, model: model.model, scores,
    thresholdsMet: (scores.firstRate ?? 0) >= thresholds.firstRate && (scores.withinThreeRate ?? 0) >= thresholds.withinThreeRate }
}
