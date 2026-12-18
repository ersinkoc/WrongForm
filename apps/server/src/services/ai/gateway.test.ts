import { v } from '@oxog/vld'
import { createRegistryCatalog, createServerContext, parsePluginManifest, ServiceRegistry, WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createAiGateway } from './gateway.js'
import type { AiGatewayDependencies } from './gateway.js'

const manifest = parsePluginManifest({ id: 'fixture-ai', version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Fixture AI' }, description: { en: 'Local test messages' }, entries: {}, integrity: {}, contributes: ['aiProviders'], permissions: [] })
const scope = { tenantId: 'enabled', requestId: 'test-request' }
const request: AiChatRequest = { feature: 'builder.generate', messages: [{ role: 'user', content: 'Make a contact form' }], stream: true }
const config = v.strictObject({ key: v.string().min(1) })

type FixtureChat = (configuration: v.infer<typeof config>, request: AiChatRequest & { model: string }) => AsyncIterable<AiChunk>

type FixtureModels = readonly { readonly id: string; readonly local: boolean; readonly vision?: boolean }[]

function fixture(output: FixtureChat, overrides: Partial<AiGatewayDependencies> = {}, models: FixtureModels = []) {
  const registries = createRegistryCatalog(tenantId => new Set(tenantId === 'enabled' ? [manifest.id] : []))
  const { context, seal } = createServerContext(manifest, registries, new ServiceRegistry())
  const chat = vi.fn<FixtureChat>(output)
  const listModels = vi.fn<(configuration: v.infer<typeof config>, signal?: AbortSignal) => Promise<FixtureModels>>(async () => models)
  context.aiProviders?.register({ name: 'chat', configSchema: config, listModels, chat })
  seal()
  const settle = vi.fn<Awaited<ReturnType<AiGatewayDependencies['reserve']>>['settle']>(async () => {})
  const reserve = vi.fn(async () => ({ settle }))
  const resolveTarget = vi.fn(async () => ({ provider: `${manifest.id}/chat`, model: 'fixture-model', configuration: { key: 'synthetic' } }))
  const prepare = vi.fn(async () => ({ ...request, messages: [{ role: 'user' as const, content: 'Prepared request' }] }))
  const gateway = createAiGateway({ registries, resolveTarget, reserve, prepare, ...overrides })
  return { gateway, chat, listModels, settle, reserve, resolveTarget, prepare, registries }
}

async function collect(stream: AsyncIterable<AiChunk>) {
  const result: AiChunk[] = []
  for await (const chunk of stream) result.push(chunk)
  return result
}

test('normalizes text, tool fragments, cumulative usage and terminal accounting', async () => {
  const { gateway, chat, listModels, settle, reserve, prepare } = fixture(async function* () {
    yield { type: 'usage', inputTokens: 10, outputTokens: 0 }
    yield { type: 'text', delta: 'Drafting' }
    yield { type: 'toolCall', id: 'call-one', name: 'propose_changes', inputDelta: '{' }
    yield { type: 'toolCall', id: 'call-one', inputDelta: '}' }
    yield { type: 'usage', inputTokens: 10, outputTokens: 5 }
    yield { type: 'done' }
    yield { type: 'text', delta: 'Outside the completed response' }
  })
  const output = await collect(gateway.chat(scope, request))
  expect(output).toEqual([
    { type: 'text', delta: 'Drafting' }, { type: 'toolCall', id: 'call-one', name: 'propose_changes', inputDelta: '{' },
    { type: 'toolCall', id: 'call-one', inputDelta: '}' }, { type: 'usage', inputTokens: 10, outputTokens: 5 }, { type: 'done' },
  ])
  expect(chat).toHaveBeenCalledExactlyOnceWith({ key: 'synthetic' }, expect.objectContaining({ model: 'fixture-model', messages: [{ role: 'user', content: 'Prepared request' }] }))
  expect(prepare).toHaveBeenCalledExactlyOnceWith(scope, request)
  expect(listModels).not.toHaveBeenCalled()
  expect(reserve).toHaveBeenCalledExactlyOnceWith(scope, { provider: `${manifest.id}/chat`, model: 'fixture-model' }, expect.any(Object))
  expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'completed', usage: { inputTokens: 10, outputTokens: 5 } })
})

test('rejects disabled providers, invalid configuration and full quotas before calling the provider', async () => {
  async function* output(): AsyncIterable<AiChunk> { yield { type: 'done' } }
  const disabled = fixture(output)
  await expect(collect(disabled.gateway.chat({ ...scope, tenantId: 'disabled' }, request))).rejects.toMatchObject({ code: 'ai.provider_unavailable' })
  expect(disabled.reserve).not.toHaveBeenCalled()
  expect(disabled.chat).not.toHaveBeenCalled()
  const invalid = fixture(output, { resolveTarget: async () => ({ provider: `${manifest.id}/chat`, model: 'fixture-model', configuration: {} }) })
  await expect(collect(invalid.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'validation.ai_configuration' })
  expect(invalid.chat).not.toHaveBeenCalled()
  const full = fixture(output, { reserve: async () => { throw new WfError('quota.ai_tokens', 'Monthly capacity exhausted') } })
  await expect(collect(full.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'quota.ai_tokens' })
  expect(full.chat).not.toHaveBeenCalled()
  const busy = fixture(output, { reserve: async () => { throw new WfError('ai.busy', 'Concurrent capacity exhausted') } })
  await expect(collect(busy.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'ai.busy' })
  expect(busy.chat).not.toHaveBeenCalled()
})

test('requires a privacy guard before sending protected response data', async () => {
  const { chat, reserve, listModels, registries } = fixture(async function* () { yield { type: 'done' } })
  const gateway = createAiGateway({
    registries, reserve,
    resolveTarget: async () => ({ provider: manifest.id + '/chat', model: 'fixture-model', configuration: { key: 'synthetic' }, piiPolicy: 'mask' }),
  })
  const protectedRequest: AiChatRequest = {
    ...request, feature: 'data.ask', responseData: { values: { email: 'person@example.test' }, sensitive: [['email']] },
  }
  await expect(collect(gateway.chat(scope, protectedRequest))).rejects.toMatchObject({ code: 'validation.ai_privacy_unavailable' })
  expect(chat).not.toHaveBeenCalled()
  expect(reserve).not.toHaveBeenCalled()
  expect(listModels).not.toHaveBeenCalled()
})

test('settles an interrupted stream once and retains accounted usage', async () => {
  const { gateway, settle } = fixture(async function* () {
    yield { type: 'usage', inputTokens: 12, outputTokens: 0 }
    yield { type: 'text', delta: 'First chunk' }
    yield { type: 'done' }
  })
  for await (const chunk of gateway.chat(scope, request)) {
    expect(chunk).toEqual({ type: 'text', delta: 'First chunk' })
    break
  }
  expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'cancelled', usage: { inputTokens: 12, outputTokens: 0 } })
})

test('preserves the caller abort signal through preparation and settles cancelled usage', async () => {
  const { gateway, chat, settle } = fixture(async function* () {
    yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
    yield { type: 'text', delta: 'First chunk' }
    yield { type: 'done' }
  })
  const controller = new AbortController()
  const consume = async () => {
    for await (const chunk of gateway.chat(scope, { ...request, signal: controller.signal })) {
      expect(chunk.type).toBe('text')
      controller.abort()
    }
  }
  await expect(consume()).rejects.toMatchObject({ name: 'AbortError' })
  expect(chat.mock.calls[0]?.[1].signal?.reason).toBe(controller.signal.reason)
  expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'cancelled', usage: { inputTokens: 2, outputTokens: 0 } })
})

test('settles the reservation when a provider stops yielding past its deadline', async () => {
  const deadline = new AbortController()
  const stub = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  let markEntered: () => void = () => {}
  let releasePending: () => void = () => {}
  const entered = new Promise<void>(resolve => { markEntered = resolve })
  const pending = new Promise<void>(resolve => { releasePending = resolve })
  const { gateway, settle } = fixture(async function* () {
    markEntered()
    await pending
    yield { type: 'done' }
  })
  try {
    const outcome = collect(gateway.chat(scope, request))
    const rejected = expect(outcome).rejects.toMatchObject({ code: 'ai.timed_out' })
    await entered
    expect(stub).toHaveBeenCalledWith(240_000)
    deadline.abort(new DOMException('Fixture deadline', 'TimeoutError'))
    await rejected
    expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'cancelled', usage: undefined })
  } finally {
    releasePending()
    stub.mockRestore()
  }
})

test('masks provider errors and rejects incomplete streams', async () => {
  const failing = fixture(async function* () {
    yield { type: 'usage', inputTokens: 8, outputTokens: 0 }
    throw new Error('Private upstream response')
  })
  await expect(collect(failing.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'ai.provider_failed', message: 'The AI provider could not complete the request' })
  expect(failing.settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: { inputTokens: 8, outputTokens: 0 } })
  const incomplete = fixture(async function* () { yield { type: 'text', delta: 'Partial response' } })
  await expect(collect(incomplete.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'ai.provider_failed' })
  expect(incomplete.settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: undefined })
})

test('keeps recorded usage when the provider sends an invalid continuation', async () => {
  const rollback = fixture(async function* () {
    yield { type: 'usage', inputTokens: 10, outputTokens: 5 }
    yield { type: 'usage', inputTokens: 10, outputTokens: 4 }
  })
  await expect(collect(rollback.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'ai.provider_failed' })
  expect(rollback.settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: { inputTokens: 10, outputTokens: 5 } })
  const missingTool = fixture(async function* () { yield { type: 'toolCall', id: 'unknown-call', inputDelta: '{}' } })
  await expect(collect(missingTool.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'ai.provider_failed' })
  expect(missingTool.settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: undefined })
})

function providerHttpError(status: number) {
  return Object.assign(new Error('Synthetic provider HTTP rejection'), { code: 'ai.provider_http_error', status })
}

const fallbackOptions: Partial<AiGatewayDependencies> = {
  resolveTarget: async () => ({
    provider: `${manifest.id}/chat`, model: 'fixture-model', configuration: { key: 'synthetic' },
    fallback: { provider: `${manifest.id}/chat`, model: 'backup' },
  }),
}

test('requires a catalog-confirmed local model before reserving a protected request', async () => {
  const provider = `${manifest.id}/chat`
  const localOnly = {
    resolveTarget: async () => ({ provider, model: 'fixture-model', configuration: { key: 'synthetic' }, requireLocal: true }),
  }
  const protectedRequest = { ...request, feature: 'submission.extract' as const }
  async function* answer(): AsyncIterable<AiChunk> { yield { type: 'done' } }
  for (const models of [[], [{ id: 'fixture-model', local: false }]]) {
    const remote = fixture(answer, localOnly, models)
    await expect(collect(remote.gateway.chat(scope, protectedRequest))).rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
    expect(remote.chat).not.toHaveBeenCalled()
    expect(remote.reserve).not.toHaveBeenCalled()
  }
  const local = fixture(answer, localOnly, [{ id: 'fixture-model', local: true }])
  await expect(collect(local.gateway.chat(scope, protectedRequest))).resolves.toEqual([{ type: 'done' }])
  expect(local.reserve).toHaveBeenCalledOnce()
})

test('a remote fallback receives no protected input and consumes no reservation', async () => {
  const provider = `${manifest.id}/chat`
  const admitModelLookup = vi.fn(async () => {})
  const localOnly = {
    admitModelLookup,
    resolveTarget: async () => ({
      provider, model: 'fixture-model', configuration: { key: 'synthetic' }, requireLocal: true,
      fallback: { provider, model: 'backup' },
    }),
  }
  const { gateway, chat, reserve, listModels } = fixture(async function* () {
    yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
    throw providerHttpError(503)
  }, localOnly, [{ id: 'fixture-model', local: true }, { id: 'backup', local: false }])
  await expect(collect(gateway.chat(scope, { ...request, feature: 'data.ask' })))
    .rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
  expect(chat).toHaveBeenCalledOnce()
  expect(reserve).toHaveBeenCalledOnce()
  expect(listModels).toHaveBeenCalledOnce()
  expect(admitModelLookup).toHaveBeenCalledExactlyOnceWith(scope.tenantId)
})

test('retries the alternate model once before producing content and accounts for both attempts', async () => {
  const { gateway, chat, reserve, settle, prepare } = fixture(async function* (_configuration, { model }) {
    if (model === 'fixture-model') {
      yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
      throw providerHttpError(503)
    }
    yield { type: 'text', delta: 'Backup' }
    yield { type: 'usage', inputTokens: 5, outputTokens: 2 }
    yield { type: 'done' }
  }, fallbackOptions)
  await expect(collect(gateway.chat(scope, request))).resolves.toEqual([
    { type: 'text', delta: 'Backup' }, { type: 'usage', inputTokens: 5, outputTokens: 2 }, { type: 'done' },
  ])
  expect(prepare).toHaveBeenCalledOnce()
  expect(chat).toHaveBeenCalledTimes(2)
  expect(reserve).toHaveBeenNthCalledWith(1, scope, { provider: `${manifest.id}/chat`, model: 'fixture-model' }, expect.any(Object))
  expect(reserve).toHaveBeenNthCalledWith(2, scope, { provider: `${manifest.id}/chat`, model: 'backup' }, expect.any(Object))
  expect(settle).toHaveBeenNthCalledWith(1, { status: 'failed', usage: { inputTokens: 2, outputTokens: 0 } })
  expect(settle).toHaveBeenNthCalledWith(2, { status: 'completed', usage: { inputTokens: 5, outputTokens: 2 } })
})

test('keeps already produced output on failure and avoids a second provider call', async () => {
  const { gateway, reserve, settle, chat } = fixture(async function* () {
    yield { type: 'toolCall', id: 'tool', name: 'propose_changes', inputDelta: '{' }
    throw providerHttpError(503)
  }, fallbackOptions)
  const stream = gateway.chat(scope, request)[Symbol.asyncIterator]()
  await expect(stream.next()).resolves.toMatchObject({ value: { type: 'toolCall', id: 'tool' }, done: false })
  await expect(stream.next()).rejects.toMatchObject({ code: 'ai.provider_failed' })
  expect(chat).toHaveBeenCalledOnce()
  expect(reserve).toHaveBeenCalledOnce()
  expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: undefined })
})

test('respects cancellation and the additional reservation before fallback is invoked', async () => {
  const controller = new AbortController()
  const interrupted = fixture(async function* () {
    yield { type: 'usage', inputTokens: 3, outputTokens: 0 }
    controller.abort()
    throw controller.signal.reason
  }, fallbackOptions)
  await expect(collect(interrupted.gateway.chat(scope, { ...request, signal: controller.signal }))).rejects.toMatchObject({ name: 'AbortError' })
  expect(interrupted.chat).toHaveBeenCalledOnce()
  expect(interrupted.settle).toHaveBeenCalledExactlyOnceWith({ status: 'cancelled', usage: { inputTokens: 3, outputTokens: 0 } })

  const reserve = vi.fn<AiGatewayDependencies['reserve']>().mockResolvedValueOnce({ async settle() {} })
    .mockRejectedValueOnce(new WfError('quota.ai_tokens', 'Monthly capacity exhausted'))
  const limited = fixture(async function* () {
    yield { type: 'usage', inputTokens: 1, outputTokens: 0 }
    throw providerHttpError(503)
  }, { ...fallbackOptions, reserve })
  await expect(collect(limited.gateway.chat(scope, request))).rejects.toMatchObject({ code: 'quota.ai_tokens' })
  expect(limited.chat).toHaveBeenCalledOnce()
  expect(reserve).toHaveBeenCalledTimes(2)
})

test.each([
  providerHttpError(408), providerHttpError(429), providerHttpError(502), new WfError('network.timeout', 'Synthetic deadline'),
])('uses one fallback for a transient provider failure before output', async failure => {
  const { gateway, chat, reserve } = fixture(async function* (_configuration, { model }) {
    if (model === 'fixture-model') throw failure
    yield { type: 'done' }
  }, fallbackOptions)
  await expect(collect(gateway.chat(scope, request))).resolves.toEqual([{ type: 'done' }])
  expect(chat).toHaveBeenCalledTimes(2)
  expect(reserve).toHaveBeenCalledTimes(2)
})

test.each([
  providerHttpError(401), providerHttpError(422), new Error('Private provider protocol details'),
])('reports a permanent failure without retrying or disclosing the provider error', async failure => {
    const { gateway, chat, reserve, settle } = fixture(async function* () {
      yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
      throw failure
    }, fallbackOptions)
    await expect(collect(gateway.chat(scope, request))).rejects.toMatchObject({
      code: 'ai.provider_failed', message: 'The AI provider could not complete the request',
    })
    expect(chat).toHaveBeenCalledOnce()
    expect(reserve).toHaveBeenCalledOnce()
    expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: { inputTokens: 2, outputTokens: 0 } })
  })

const image: AiChatRequest = {
  ...request, feature: 'digitize', messages: [{ role: 'user', content: [{ type: 'image', mime: 'image/png', data: Uint8Array.of(1, 2, 3) }] }],
}
const imagePreparation = { prepare: async () => image }

async function* complete(): AsyncIterable<AiChunk> { yield { type: 'done' } }

test.each([
  [{ id: 'fixture-model', local: false }],
  [{ id: 'fixture-model', local: false, vision: false }],
  [{ id: 'other', local: false, vision: true }],
])('denies an image before quota or generation when the selected model has no declared support', async model => {
  const { gateway, listModels, reserve, chat } = fixture(complete, imagePreparation, [model])
  await expect(collect(gateway.chat(scope, image))).rejects.toMatchObject({ code: 'validation.ai_model_capability' })
  expect(listModels).toHaveBeenCalledExactlyOnceWith({ key: 'synthetic' }, expect.any(AbortSignal))
  expect(reserve).not.toHaveBeenCalled()
  expect(chat).not.toHaveBeenCalled()
})

test('checks the prepared content and passes image bytes to the compatible model', async () => {
  const { gateway, listModels, reserve, chat } = fixture(complete, imagePreparation,
    [{ id: 'fixture-model', local: false, vision: true }])
  await expect(collect(gateway.chat(scope, request))).resolves.toEqual([{ type: 'done' }])
  expect(reserve).toHaveBeenCalledOnce()
  expect(chat).toHaveBeenCalledExactlyOnceWith({ key: 'synthetic' },
    expect.objectContaining({ model: 'fixture-model', messages: image.messages }))
  expect(listModels).toHaveBeenCalledOnce()
})

test('does not send an image to a fallback model with no image support', async () => {
  const { gateway, chat, listModels, reserve, settle } = fixture(async function* () {
    yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
    throw providerHttpError(503)
  }, { ...fallbackOptions, ...imagePreparation }, [
    { id: 'fixture-model', local: false, vision: true }, { id: 'backup', local: false, vision: false },
  ])
  await expect(collect(gateway.chat(scope, image))).rejects.toMatchObject({ code: 'validation.ai_model_capability' })
  expect(listModels).toHaveBeenCalledOnce()
  expect(chat).toHaveBeenCalledOnce()
  expect(reserve).toHaveBeenCalledOnce()
  expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'failed', usage: { inputTokens: 2, outputTokens: 0 } })
})

test('masks catalogue failures and preserves cancellation before reservation', async () => {
  const failed = fixture(complete, imagePreparation)
  failed.listModels.mockRejectedValueOnce(new Error('Private provider response'))
  await expect(collect(failed.gateway.chat(scope, image))).rejects.toMatchObject({
    code: 'ai.connection_failed', message: 'The provider connection could not be verified',
  })
  expect(failed.reserve).not.toHaveBeenCalled()
  expect(failed.chat).not.toHaveBeenCalled()

  const controller = new AbortController()
  const interrupted = fixture(complete, imagePreparation)
  interrupted.listModels.mockImplementationOnce(async () => { controller.abort(); return [] })
  await expect(collect(interrupted.gateway.chat(scope, { ...image, signal: controller.signal })))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(interrupted.reserve).not.toHaveBeenCalled()
  expect(interrupted.chat).not.toHaveBeenCalled()

  const cancelledAdmission = new AbortController()
  const afterAdmission = fixture(complete, { ...imagePreparation, async admitModelLookup() { cancelledAdmission.abort() } })
  await expect(collect(afterAdmission.gateway.chat(scope, { ...image, signal: cancelledAdmission.signal })))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(afterAdmission.listModels).not.toHaveBeenCalled()
  expect(afterAdmission.reserve).not.toHaveBeenCalled()
})

test('unclassified summary document text requires local primary and fallback and is blocked before preparation', async () => {
  const attachmentScope = { ...scope, unclassifiedDocumentText: true as const }
  const attachmentRequest = { ...request, feature: 'submission.summarize' as const }
  async function* answer(): AsyncIterable<AiChunk> { yield { type: 'done' } }
  const remote = fixture(answer, {}, [{ id: 'fixture-model', local: false }])
  await expect(collect(remote.gateway.chat(attachmentScope, attachmentRequest)))
    .rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
  expect(remote.chat).not.toHaveBeenCalled()
  expect(remote.reserve).not.toHaveBeenCalled()
  const blocked = fixture(answer, { resolveTarget: async () => ({
    provider: `${manifest.id}/chat`, model: 'fixture-model', configuration: { key: 'synthetic' }, piiPolicy: 'block',
  }) })
  await expect(collect(blocked.gateway.chat(attachmentScope, attachmentRequest)))
    .rejects.toMatchObject({ code: 'validation.ai_pii_blocked' })
  expect(blocked.prepare).not.toHaveBeenCalled()
  expect(blocked.chat).not.toHaveBeenCalled()
  const local = fixture(answer, {}, [{ id: 'fixture-model', local: true }])
  await expect(collect(local.gateway.chat(attachmentScope, attachmentRequest))).resolves.toEqual([{ type: 'done' }])
  expect(local.prepare).toHaveBeenCalledExactlyOnceWith(attachmentScope, attachmentRequest, 'mask')
  const fallback = fixture(async function* () {
    yield { type: 'usage', inputTokens: 2, outputTokens: 0 }
    throw providerHttpError(503)
  }, fallbackOptions, [{ id: 'fixture-model', local: true }, { id: 'backup', local: false }])
  await expect(collect(fallback.gateway.chat(attachmentScope, attachmentRequest)))
    .rejects.toMatchObject({ code: 'validation.ai_model_local_required' })
  expect(fallback.chat).toHaveBeenCalledOnce()
  expect(fallback.reserve).toHaveBeenCalledOnce()
})
