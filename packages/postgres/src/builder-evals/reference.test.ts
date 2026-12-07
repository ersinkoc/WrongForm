import { emptySchema } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { evaluateReference } from './reference.js'
import { loadCases } from './report.js'

const settings = {
  WRONGFORM_AI_EVAL_ORIGIN: 'http://127.0.0.1:4189',
  WRONGFORM_AI_EVAL_TENANT: 'tnt_fixture',
  WRONGFORM_AI_EVAL_WORKSPACE: 'ws_fixture',
  WRONGFORM_AI_EVAL_KEY: 'evaluation-fixture',
}
const provider = { id: 'ai-openai/chat', pluginId: 'ai-openai', name: { en: 'OpenAI' }, active: true, key: 'set' }

function configuredModel(model = 'eval-model', overrides: object = {}) {
  return Response.json({
    selection: { provider: provider.id, model, ...overrides },
    providers: [provider], usage: { period: '2026-01', usedTokens: '0', limit: 50_000 },
  })
}

test('leaves reference evaluation unconfigured without sending credentials or prompts', async () => {
  const request = vi.fn<typeof fetch>()
  const cases = await loadCases()
  await expect(evaluateReference(cases, {}, request)).resolves.toEqual({ status: 'not_configured' })
  await expect(evaluateReference(cases, { ...settings, WRONGFORM_AI_EVAL_ORIGIN: 'http://example.test' }, request))
    .resolves.toEqual({ status: 'unavailable', reason: 'invalid_configuration' })
  expect(request).not.toHaveBeenCalled()
})

test('scores the configured reference stream and checks that its selected model did not change', async () => {
  const [fixture] = await loadCases()
  if (!fixture) throw new Error('Expected the contact fixture')
  const original = emptySchema('en')
  const name = { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'full_name', label: { en: 'Full name' },
    layout: { span: 12 }, props: {}, logic: { required: true } }
  const email = { ...name, id: 'nd_02', type: 'core-fields/email', key: 'email', label: { en: 'Email' } }
  const preview = { ...original, pages: [{ id: 'pg_01', title: { en: 'Contact' }, children: ['nd_01', 'nd_02'] }],
    nodes: { nd_01: name, nd_02: email } }
  function modelResponse() {
    const events = [
      { type: 'attempt', number: 1 }, { type: 'proposal', preview, transaction: {
        txId: 'fixture-proposal', source: 'ai', baseRev: 0,
        ops: [{ opId: 'name', op: { kind: 'node.insert', node: name, index: 0, parent: { page: 'pg_01' }, descendants: [] } }],
      } }, { type: 'done' },
    ]
    return new Response(events.map(event => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(''),
      { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  }
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(configuredModel()).mockResolvedValueOnce(modelResponse()).mockResolvedValueOnce(configuredModel())
  await expect(evaluateReference([fixture], settings, request)).resolves.toMatchObject({
    status: 'measured', provider: provider.id, model: 'eval-model', thresholdsMet: true,
    scores: { firstRate: 1, withinThreeRate: 1, cases: [{ id: fixture.id, attempts: 1, result: 'matched' }] },
  })
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    settings.WRONGFORM_AI_EVAL_ORIGIN + '/api/v1/ai/settings',
    settings.WRONGFORM_AI_EVAL_ORIGIN + '/api/v1/ai/builder/generate',
    settings.WRONGFORM_AI_EVAL_ORIGIN + '/api/v1/ai/settings',
  ])
  const options = request.mock.calls[1]?.[1]
  expect(options).toMatchObject({ method: 'POST', redirect: 'error',
    body: JSON.stringify({ prompt: fixture.prompt, locale: fixture.locale, mode: fixture.mode, workspaceId: settings.WRONGFORM_AI_EVAL_WORKSPACE }) })
  expect(Object.fromEntries(new Headers(options?.headers))).toMatchObject({
    authorization: 'Bearer evaluation-fixture', 'x-wf-tenant': settings.WRONGFORM_AI_EVAL_TENANT, accept: 'text/event-stream',
  })

  const perFeature = { 'builder.generate': { provider: provider.id, model: 'feature-model' } }
  request.mockResolvedValueOnce(configuredModel('eval-model', { perFeature })).mockResolvedValueOnce(modelResponse())
    .mockResolvedValueOnce(configuredModel('other-default', { perFeature }))
  await expect(evaluateReference([fixture], settings, request)).resolves.toMatchObject({
    status: 'measured', provider: provider.id, model: 'feature-model', thresholdsMet: true,
  })

  request.mockResolvedValueOnce(configuredModel()).mockResolvedValueOnce(modelResponse()).mockResolvedValueOnce(configuredModel('other-model'))
  await expect(evaluateReference([fixture], settings, request))
    .resolves.toEqual({ status: 'unavailable', reason: 'selection_changed' })
})

test('does not score a fallback model or responses that never produce a reference attempt', async () => {
  const cases = await loadCases()
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(configuredModel('eval-model', { fallbackModel: 'fallback' }))
  await expect(evaluateReference(cases, settings, request)).resolves.toEqual({ status: 'unavailable', reason: 'provider_unavailable' })
  expect(request).toHaveBeenCalledTimes(1)
  request.mockResolvedValueOnce(configuredModel('eval-model', { fallback: { provider: 'ai-anthropic/chat', model: 'backup' } }))
  await expect(evaluateReference(cases, settings, request)).resolves.toEqual({ status: 'unavailable', reason: 'provider_unavailable' })
  expect(request).toHaveBeenCalledTimes(2)
  request.mockResolvedValueOnce(configuredModel()).mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(configuredModel())
  await expect(evaluateReference(cases.slice(0, 1), settings, request)).resolves.toEqual({ status: 'unavailable', reason: 'requests_failed' })
})
