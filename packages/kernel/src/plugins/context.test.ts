import type { AiToolDef, PdfElementRenderModel, PdfLayoutRenderSource, PdfRenderInput, PdfRendererDef, ServerContext, WidgetQueryContext } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { v } from '@oxog/vld'
import { RequestContextStore } from '../context/request-context.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'
import { createPermissionCheck } from './permissions.js'

const manifest = parsePluginManifest({
  id: 'example-plugin', version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
  displayName: { en: 'Example' }, description: { en: 'An example plugin' }, entries: {}, integrity: {},
  contributes: ['fields', 'locales', 'adminPages', 'builderPanels'],
  permissions: ['forms:read', 'secrets', 'tenants:iterate'],
})
const denied = expect.objectContaining({ code: 'plugin.permission_denied' })

test('provides only declared server contribution facades and assigns plugin ownership', () => {
  const registries = createRegistryCatalog(() => new Set())
  const { context } = createServerContext(manifest, registries, new ServiceRegistry())
  const definition = { name: 'example', api: 'extra', pluginId: 'unrelated' }

  context.fields?.register(definition)
  context.locales?.registerMessages('en', { greeting: 'Hello' })
  context.locales?.registerAddressFormat({ country: 'EE', fields: [] })
  context.locales?.registerPhoneMeta({ country: 'EE', callingCode: '+372' })
  context.adminPages?.register({ id: 'billing', path: '/billing' })

  expect(registries.fields.get('example-plugin/example')).toMatchObject({
    ...definition, pluginId: 'example-plugin',
  })
  expect(registries.locales.byPlugin(manifest.id).map(entry => entry.name)).toEqual([
    'messages:en', 'address:EE', 'phone:EE',
  ])
  expect(registries.adminPages.get('example-plugin/billing')).toMatchObject({ path: '/billing' })
  expect(context.plugin).toEqual({ id: manifest.id, version: manifest.version })
  expect(() => context.validators).toThrow(denied)
  expect(() => Reflect.get(context, 'builderPanels')).toThrow(denied)
  expect(() => Reflect.get(context, '__proto__')).toThrow(denied)
  expect(Reflect.get(context, Symbol.toStringTag)).toBeUndefined()
  expect(Object.getPrototypeOf(context)).toBeNull()
  expect('validators' in context).toBe(false)
})

test('validates AI provider registration within the declared plugin lifecycle', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const source = { ...manifest, contributes: ['aiProviders' as const] }
  const { context, seal } = createServerContext(source, registries, new ServiceRegistry())
  const provider = { name: 'chat', configSchema: v.object({ key: v.string() }), async listModels() { return [] },
    async *chat() { yield { type: 'done' as const } } }
  expect(() => context.aiProviders?.register({ ...provider, chat: undefined } as unknown as typeof provider))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_contribution' }))
  context.aiProviders?.register(provider)
  expect(await registries.aiProviders.forTenant('enabled')).toMatchObject([{ fullName: `${manifest.id}/chat`, pluginId: manifest.id }])
  expect(await registries.aiProviders.forTenant('disabled')).toEqual([])
  seal()
  expect(() => context.aiProviders?.register(provider)).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
})

test('validates dashboard widget setup and queries only from the active tenant', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const requests = new RequestContextStore()
  const services = new ServiceRegistry()
  expect(() => createServerContext(manifest, registries, services).context.dashboardWidgets).toThrow(denied)
  const registration = createServerContext({ ...manifest, contributes: ['dashboardWidgets'] }, registries, services, { requests })
  const widgets = registration.context.dashboardWidgets ?? expect.unreachable('Expected the widget registry')
  const configSchema = v.strictObject({ label: v.string().trim().min(1) })
  const query = vi.fn(async ({ label }: { label: string }) => ({ label, value: 42 }))
  const contribution = { name: 'total', label: { en: 'Total' }, icon: 'chart', configSchema, defaultSize: { w: 4, h: 2 }, query }
  const invalid = expect.objectContaining({ code: 'plugin.invalid_contribution' })
  expect(() => widgets.register({ ...contribution, name: '../other' })).toThrow(invalid)
  expect(() => widgets.register({ ...contribution, label: {} })).toThrow(invalid)
  expect(() => widgets.register({ ...contribution, defaultSize: { w: 13, h: 2 } })).toThrow(invalid)
  widgets.register(contribution)
  registration.seal()
  expect(() => widgets.register({ ...contribution, name: 'late' })).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  const widget = registries.dashboardWidgets.get(manifest.id + '/total') ?? expect.unreachable('Expected the widget')
  const scope = {
    tenantId: 'enabled', requestId: 'request', actor: { kind: 'system' as const }, locale: 'en', now: new Date(),
    permissions: { tenant: new Set<string>(), workspaces: new Map() },
  }
  const queryContext: WidgetQueryContext = {
    tenantId: 'enabled', locale: 'en', signal: new AbortController().signal,
    formMetrics: vi.fn(),
    formChoiceDistribution: vi.fn(),
    workflowMetrics: vi.fn(),
  }
  const run = (input: unknown, tenantId = scope.tenantId, context = queryContext) =>
    requests.run({ ...scope, tenantId }, () => widget.query(input, context))
  const input = { label: '  Resolved total  ' }
  await expect(widget.query(input, queryContext)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(run(input, 'disabled', { ...queryContext, tenantId: 'disabled' })).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(run(input, 'enabled', { ...queryContext, tenantId: 'other' })).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(run({ label: '' })).rejects.toMatchObject({ code: 'validation.dashboard_widget' })
  await expect(run(input, 'enabled', { ...queryContext, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  await expect(run(input)).resolves.toEqual({ label: 'Resolved total', value: 42 })
  expect(query).toHaveBeenCalledExactlyOnceWith({ label: 'Resolved total' }, queryContext)
  registration.revoke()
  await expect(run(input)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('registers validated AI tools under the enabled plugin and seals the registration', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const services = new ServiceRegistry()
  const undeclared = createServerContext(manifest, registries, services)
  expect(() => undeclared.context.aiTools).toThrow(denied)
  const source = { ...manifest, contributes: ['aiTools' as const] }
  const { context, seal } = createServerContext(source, registries, services)
  const inputSchema = v.strictObject({ name: v.string().min(1) })
  const definition: AiToolDef<v.infer<typeof inputSchema>> = {
    name: 'say-hello', description: 'Greet someone.', features: ['builder.chat'], inputSchema,
    async run({ name }) { return { greeting: name } },
  }
  const invalid = expect.objectContaining({ code: 'plugin.invalid_contribution' })
  expect(() => context.aiTools?.register({ ...definition, name: 'other/tool' })).toThrow(invalid)
  expect(() => context.aiTools?.register({ ...definition, features: [] })).toThrow(invalid)
  expect(() => context.aiTools?.register({ ...definition, features: ['builder.chat', 'builder.chat'] })).toThrow(invalid)
  expect(() => context.aiTools?.register({ ...definition, inputSchema: {} } as unknown as typeof definition)).toThrow(invalid)
  expect(() => context.aiTools?.register({
    ...definition, inputSchema: { safeParse: inputSchema.safeParse },
  } as unknown as typeof definition)).toThrow(invalid)
  expect(() => context.aiTools?.register({ ...definition, run: undefined } as unknown as typeof definition)).toThrow(invalid)
  expect(registries.aiTools.list()).toEqual([])

  context.aiTools?.register(definition)
  expect(await registries.aiTools.forTenant('enabled')).toMatchObject([{
    fullName: `${manifest.id}/say-hello`, pluginId: manifest.id, features: ['builder.chat'], inputSchema,
  }])
  expect(await registries.aiTools.forTenant('disabled')).toEqual([])
  seal()
  expect(() => context.aiTools?.register({ ...definition, name: 'later' })).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  registries.aiTools.freeze()
  registries.aiTools.unregisterPlugin(manifest.id)
  const reloaded = createServerContext(source, registries, services, { reloading: true })
  reloaded.context.aiTools?.register(definition)
  expect(await registries.aiTools.forTenant('enabled')).toHaveLength(1)
})

test('closing registration and revoking the context also affect cached methods', async () => {
  const services = new ServiceRegistry()
  const { context, seal, revoke, startHandlers, stopHandlers } = createServerContext(
    manifest, createRegistryCatalog(() => new Set()), services,
  )
  const fields = context.fields
  const { provide, use } = context.services
  const { onStart, onStop } = context.lifecycle
  const lifecycle: unknown[] = []
  provide('example.answer', 42)
  onStart(async () => { lifecycle.push(use('example.answer')) })
  onStop(() => { lifecycle.push('stopped') })
  seal()

  const closed = expect.objectContaining({ code: 'plugin.registration_closed' })
  expect(() => fields?.register({ name: 'later' })).toThrow(closed)
  expect(() => provide('example.later', 0)).toThrow(closed)
  expect(() => onStart(() => undefined)).toThrow(closed)
  expect(() => onStop(() => undefined)).toThrow(closed)
  for (const callback of [...startHandlers, ...stopHandlers]) await callback()
  expect(lifecycle).toEqual([42, 'stopped'])

  revoke()
  expect(() => context.plugin).toThrow(denied)
  expect(() => use('example.answer')).toThrow(denied)
  expect(() => fields?.register({ name: 'after-stop' })).toThrow(denied)
})

test('records executable names for standard and namespaced expression contributions', () => {
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  for (const [id, namespace, name, callName] of [
    ['core-functions', undefined, 'round', 'round'],
    ['example-plugin', 'example', 'example.sum', 'example.sum'],
    ['default-namespace', undefined, 'total', 'default_namespace.total'],
  ] as const) {
    const source = parsePluginManifest({ ...manifest, id, trust: 'core', functionsNamespace: namespace, contributes: ['functions'] })
    const { context } = createServerContext(source, registries, services)
    context.functions?.register({ name })
    expect(registries.functions.get(`${id}/${name}`)).toMatchObject({ callName })
  }
})

test('permissions are the intersection of declarations and approved installation grants', () => {
  const approved = new Set(['forms:read', 'files:write', 'tenants:iterate'])
  const allows = createPermissionCheck(manifest, approved)
  expect(allows('forms:read')).toBe(true)
  expect(allows('secrets')).toBe(false)
  expect(allows('files:write')).toBe(false)
  expect(allows('tenants:iterate')).toBe(false)
  expect(createPermissionCheck({ ...manifest, trust: 'core' }, approved)('tenants:iterate')).toBe(true)
  approved.add('secrets')
  expect(allows('secrets')).toBe(false)
})

test('exposes network access for the approved manifest scopes and revokes retained methods', async () => {
  const scoped = { ...manifest, permissions: ['network:allowed.example.test', 'network:pending.example.test'] }
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  expect(() => createServerContext(scoped, registries, services).context.net).toThrow(denied)
  const { context, revoke } = createServerContext(scoped, registries, services, {
    approvedPermissions: new Set(['network:allowed.example.test']),
  })
  const fetch = context.net?.fetch ?? expect.unreachable('Missing approved network facade')
  await expect(fetch('https://pending.example.test')).rejects.toMatchObject({ code: 'network.host_denied' })
  revoke()
  await expect(fetch('https://allowed.example.test')).rejects.toMatchObject(denied)
})

test('exposes an installation storage factory only to the configured core adapter', async () => {
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  const storageManifest = { ...manifest, id: 'local-fixture', trust: 'core' as const, contributes: ['storage' as const] }
  const roots: string[] = []
  const localStorageFactories = new Map([[storageManifest.id, (root: string) => {
    roots.push(root)
    return { async put() {}, async delete() {}, async head() { return { size: 2 } }, async get() {
      return new ReadableStream<Uint8Array>({ start(controller) { controller.close() } })
    } }
  }]])
  const trusted = createServerContext(storageManifest, registries, services, { localStorageFactories })
  const createLocal = trusted.context.storage?.createLocal ?? expect.unreachable('Expected the trusted host factory')
  expect(await createLocal('/storage/fixture').head('example')).toEqual({ size: 2 })
  expect(roots).toEqual(['/storage/fixture'])
  expect(createServerContext({ ...storageManifest, trust: 'platform' }, registries, services,
    { localStorageFactories }).context.storage?.createLocal).toBeUndefined()
  expect(createServerContext({ ...storageManifest, id: 'another-core' }, registries, services,
    { localStorageFactories }).context.storage?.createLocal).toBeUndefined()
  trusted.revoke()
  expect(() => createLocal('/storage/fixture')).toThrow(denied)
})

test('binds the scanner only for a matching core antivirus contribution and revokes it', async () => {
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  const scanner = { ...manifest, id: 'antivirus-fixture', trust: 'core' as const, contributes: ['antivirus' as const] }
  const scanClamAv = vi.fn(async () => ({ clean: true }))
  const options = { clamAvScans: new Map([[scanner.id, scanClamAv]]) }
  const trusted = createServerContext(scanner, registries, services, options)
  const scan = trusted.context.antivirus?.scanClamAv ?? expect.unreachable('Missing host scanner')
  const source = new ReadableStream<Uint8Array>({ start(controller) { controller.close() } })
  const endpoint = { host: 'clamav', port: 3310 }
  await expect(scan(source, endpoint)).resolves.toEqual({ clean: true })
  expect(scanClamAv).toHaveBeenCalledWith(source, endpoint)
  for (const unauthorized of [{ ...scanner, trust: 'platform' as const }, { ...scanner, id: 'different-core' }]) {
    expect(createServerContext(unauthorized, registries, services, options).context.antivirus?.scanClamAv).toBeUndefined()
  }
  trusted.revoke()
  expect(() => scan(source, endpoint)).toThrow(denied)
})

test('validates PDF renderer contributions and limits them to enabled tenants', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const services = new ServiceRegistry()
  const registration = createServerContext({ ...manifest, contributes: ['pdfRenderers'] }, registries, services)
  const renderer = registration.context.pdfRenderers ?? expect.unreachable('Expected the renderer registry')
  const definition: PdfRendererDef = {
    name: 'fixture', configSchema: v.strictObject({ enabled: v.boolean() }),
    async render(input) { return new TextEncoder().encode(input.html) },
  }
  for (const invalid of [{ render: null }, { rasterize: true }, { configSchema: {} }]) {
    expect(() => renderer.register({ ...definition, ...invalid } as PdfRendererDef)).toThrow(
      expect.objectContaining({ code: 'plugin.invalid_contribution' }),
    )
  }
  renderer.register(definition)
  expect(registries.pdfRenderers.get(manifest.id + '/fixture')).toMatchObject({ pluginId: manifest.id, render: definition.render })
  expect(await registries.pdfRenderers.forTenant('enabled')).toHaveLength(1)
  expect(await registries.pdfRenderers.forTenant('disabled')).toEqual([])
  expect(() => createServerContext(manifest, registries, services).context.pdfRenderers).toThrow(denied)
  registration.seal()
  expect(() => renderer.register({ ...definition, name: 'late' })).toThrow(
    expect.objectContaining({ code: 'plugin.registration_closed' }),
  )
})

test('grants the installed PDF transport only to the enabled core PDF contribution', async () => {
  const pdf = { ...manifest, id: 'pdf-chromium', trust: 'core' as const, contributes: ['pdfRenderers' as const] }
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([pdf.id]) : new Set())
  const services = new ServiceRegistry()
  const requests = new RequestContextStore()
  const render = vi.fn(async () => new Uint8Array([1]))
  const rasterize = vi.fn(async () => [])
  const options = { requests, pdfRendererTransport: { render, rasterize } }
  const registration = createServerContext(pdf, registries, services, options)
  const provider = registration.context.pdfRenderers ?? expect.unreachable('Expected the trusted renderer')
  const transport = provider.transport ?? expect.unreachable('Expected the installed transport')
  provider.register({ name: 'chromium', configSchema: v.strictObject({}), render })
  expect(createServerContext({ ...pdf, id: 'different-core' }, registries, services, options)
    .context.pdfRenderers?.transport).toBeUndefined()
  expect(createServerContext({ ...pdf, trust: 'platform' }, registries, services, options)
    .context.pdfRenderers?.transport).toBeUndefined()
  const input: PdfRenderInput = { html: '<p>Fixture</p>', assets: {}, paper: 'A4', orientation: 'portrait',
    marginsMm: { top: 15, right: 15, bottom: 15, left: 15 } }
  const scope = {
    tenantId: 'enabled', requestId: 'request', actor: { kind: 'system' as const }, locale: 'en', now: new Date(),
    permissions: { tenant: new Set<string>(), workspaces: new Map() },
  }
  await expect(transport.render(input)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(requests.run({ ...scope, tenantId: 'disabled' }, () => transport.render(input))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  const signal = new AbortController().signal
  await expect(requests.run(scope, () => transport.render(input, signal))).resolves.toEqual(new Uint8Array([1]))
  await expect(requests.run(scope, () => transport.rasterize(new Uint8Array([1]), { dpi: 72 }, signal))).resolves.toEqual([])
  expect(render).toHaveBeenCalledExactlyOnceWith(input, signal)
  expect(rasterize).toHaveBeenCalledExactlyOnceWith(new Uint8Array([1]), { dpi: 72 }, signal)
  registration.revoke()
  await expect(requests.run(scope, () => transport.render(input))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('grants the pinned Ollama transport only to the enabled core provider', async () => {
  const ollama = { ...manifest, id: 'ai-ollama', trust: 'core' as const, contributes: ['aiProviders' as const] }
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([ollama.id]) : new Set())
  const services = new ServiceRegistry()
  const requests = new RequestContextStore()
  const response = () => Promise.resolve(Response.json({}))
  const listModels = vi.fn(response)
  const inspectModel = vi.fn(response)
  const chat = vi.fn(response)
  const options = { requests, ollamaTransport: { listModels, inspectModel, chat } }
  const registration = createServerContext(ollama, registries, services, options)
  const provider = registration.context.aiProviders ?? expect.unreachable('Expected the trusted provider')
  const transport = provider.ollama ?? expect.unreachable('Expected the installed transport')
  provider.register({ name: 'chat', configSchema: v.strictObject({}), async listModels() { return [] },
    async *chat() { yield { type: 'done' } as const } })
  expect(createServerContext({ ...ollama, id: 'other-core' }, registries, services, options)
    .context.aiProviders?.ollama).toBeUndefined()
  expect(createServerContext({ ...ollama, trust: 'platform' }, registries, services, options)
    .context.aiProviders?.ollama).toBeUndefined()
  const scope = {
    tenantId: 'enabled', requestId: 'request', actor: { kind: 'system' as const }, locale: 'en', now: new Date(),
    permissions: { tenant: new Set<string>(), workspaces: new Map() },
  }
  await expect(transport.listModels()).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(requests.run({ ...scope, tenantId: 'disabled' }, () => transport.listModels()))
    .rejects.toMatchObject({ code: 'plugin.permission_denied' })
  const signal = new AbortController().signal
  await requests.run(scope, async () => {
    await transport.listModels(signal)
    await transport.inspectModel('fixture', signal)
    await transport.chat({ model: 'fixture' }, { stream: true, signal })
  })
  expect(listModels).toHaveBeenCalledExactlyOnceWith(signal)
  expect(inspectModel).toHaveBeenCalledExactlyOnceWith('fixture', signal)
  expect(chat).toHaveBeenCalledExactlyOnceWith({ model: 'fixture' }, { stream: true, signal })
  registration.revoke()
  await expect(requests.run(scope, () => transport.listModels())).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('binds inbox actions to supplied parameters and the active plugin context', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const source = { ...manifest, contributes: ['inboxActions' as const] }
  const requests = new RequestContextStore()
  const { context, revoke, seal } = createServerContext(source, registries, new ServiceRegistry(), { requests })
  const run = vi.fn(async (_input: unknown, owner: ServerContext) => ({ message: { en: owner.plugin.id } }))
  const scope = {
    tenantId: 'enabled', requestId: 'request', actor: { kind: 'user' as const, id: 'editor' },
    locale: 'en', now: new Date('2026-03-16T12:15:00Z'), permissions: { tenant: new Set<string>(), workspaces: new Map() },
  }
  context.inboxActions?.register({
    name: 'review', label: { en: 'Queue review' }, icon: 'check', permission: 'submissions:edit', scope: 'both',
    paramsSchema: v.strictObject({ owner: v.string() }), run,
  })
  seal()
  const action = registries.inboxActions.get('example-plugin/review') ?? expect.unreachable('Expected the registered action')
  expect(await registries.inboxActions.forTenant('disabled')).toEqual([])
  await expect(requests.run(scope, () => action.execute(['sub_example'], { owner: 42 }))).rejects.toMatchObject({ code: 'validation.inbox_action_params' })
  expect(run).not.toHaveBeenCalled()
  await expect(action.execute(['sub_example'], { owner: 'Example' })).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(requests.run(scope, () => action.execute(['sub_example'], { owner: 'Example' }))).resolves.toEqual({ message: { en: manifest.id } })
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0]?.[0]).toEqual({ submissionIds: ['sub_example'], params: { owner: 'Example' } })
  revoke()
  await expect(action.execute(['sub_example'], { owner: 'Example' })).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('exposes webhook transport only to the approved core webhook plugin in a tenant scope', async () => {
  const requests = new RequestContextStore()
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  const webhook = parsePluginManifest({ ...manifest, id: 'webhooks', trust: 'core', permissions: ['webhooks:deliver'] })
  const approvedPermissions = new Set(['webhooks:deliver'])
  const authorized = createServerContext(webhook, registries, services, { requests, approvedPermissions })
  const transport = authorized.context.webhookTransport ?? expect.unreachable('Missing webhook transport')
  const input = {
    webhookId: 'whk_' + '1'.repeat(26), deliveryId: 'dlv_' + '2'.repeat(26),
    timestamp: '1773663300', signature: 'v1=' + 'a'.repeat(64), eventType: 'form.published', body: '{}',
  }
  const send = vi.fn(async () => ({ status: 202, elapsedMs: 4 }))
  transport.registerSender(send)
  const invoke = services.webhookSender ?? expect.unreachable('Sender registration was missing')
  const request = { ...input, endpoint: 'https://receiver.example.test', secret: 'fixture' }
  const signal = new AbortController().signal
  expect(() => transport.registerSender(send)).toThrow(expect.objectContaining({ code: 'plugin.duplicate_service' }))
  authorized.seal()
  expect(() => transport.registerSender(send)).toThrow(expect.objectContaining({ code: 'plugin.registration_closed' }))
  for (const [source, approvals] of [
    [{ ...webhook, trust: 'platform' as const }, approvedPermissions],
    [{ ...webhook, id: 'different-core' }, approvedPermissions],
    [webhook, new Set<string>()],
  ] as const) {
    const { context } = createServerContext(source, registries, services, { requests, approvedPermissions: approvals })
    expect(() => context.webhookTransport).toThrow(denied)
    expect(() => context.services.use('webhooks.sender')).toThrow(expect.objectContaining({ code: 'plugin.service_not_found' }))
  }
  await expect(invoke(request, signal)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  expect(send).not.toHaveBeenCalled()
  await expect(transport.post('https://receiver.example.test', input)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  const scope = {
    tenantId: 'tenant', requestId: 'job', actor: { kind: 'system' as const }, locale: 'en', now: new Date(),
    permissions: { tenant: new Set<string>(), workspaces: new Map() },
  }
  await expect(requests.run(scope, () => transport.post('http://receiver.example.test', input))).rejects.toMatchObject({
    code: 'validation.webhook_endpoint',
  })
  await expect(requests.run(scope, () => invoke(request, signal))).resolves.toEqual({ status: 202, elapsedMs: 4 })
  expect(send).toHaveBeenCalledExactlyOnceWith(request, signal)
  authorized.revoke()
  services.unregisterPlugin(webhook.id)
  expect(services.webhookSender).toBeUndefined()
  await expect(requests.run(scope, () => invoke(request, signal))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(requests.run(scope, () => transport.post('https://receiver.example.test', input))).rejects.toMatchObject({
    code: 'plugin.permission_denied',
  })
})

test('registers typed PDF elements and validates their printable input and output', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const services = new ServiceRegistry()
  const registration = createServerContext({ ...manifest, contributes: ['pdfElements'] }, registries, services)
  const elements = registration.context.pdfElements ?? expect.unreachable('Expected the PDF element registry')
  const schema = v.strictObject({ caption: v.string().trim().min(1) })
  const render = vi.fn(async () => '<p>Printable extension</p>')
  const definition = { name: 'notice', label: { en: 'Notice' }, icon: 'file-text', propsSchema: schema,
    defaultProps: { caption: ' Default ' }, render }
  expect(() => elements.register({ ...definition, name: 'broken', defaultProps: { caption: ' ' } })).toThrow(
    expect.objectContaining({ code: 'plugin.invalid_contribution' }),
  )
  expect(() => elements.register({ ...definition, name: 'other/notice' })).toThrow(
    expect.objectContaining({ code: 'plugin.invalid_contribution' }),
  )
  expect(() => createServerContext(manifest, registries, services).context.pdfElements).toThrow(denied)
  elements.register(definition)
  const wide = vi.fn(async () => 'x'.repeat(250_001))
  elements.register({ ...definition, name: 'wide', render: wide })
  registration.seal()
  expect(() => elements.register({ ...definition, name: 'late' })).toThrow(
    expect.objectContaining({ code: 'plugin.registration_closed' }),
  )

  const enabled = await registries.pdfElements.forTenant('enabled')
  const notice = enabled.find(element => element.name === 'notice') ?? expect.unreachable('Missing element')
  const wideElement = enabled.find(element => element.name === 'wide') ?? expect.unreachable('Missing large element')
  expect(notice.fullName).toBe(manifest.id + '/notice')
  expect(notice.defaultProps).toEqual({ caption: 'Default' })
  expect(await registries.pdfElements.forTenant('disabled')).toEqual([])
  const print: PdfElementRenderModel = {
    values: { publicName: 'Örnek' }, context: { item: { material: 'Gears' } },
    tenant: { name: 'Example' }, form: { title: 'Inventory', version: 1, locale: 'en' },
    submission: { id: 'example', number: 42, createdAt: '2026-03-16T08:30:12Z', status: 'new', statusLabel: 'New' },
    options: { showEmpty: false, paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 } },
  }
  await expect(notice.render({ caption: 42 }, print)).rejects.toMatchObject({ code: 'validation.document_template' })
  expect(render).not.toHaveBeenCalled()
  await expect(notice.render({ caption: ' Ready ' }, print)).resolves.toBe('<p>Printable extension</p>')
  expect(render).toHaveBeenCalledWith({ caption: 'Ready' }, print)
  await expect(wideElement.render({ caption: 'Large' }, print)).rejects.toMatchObject({ code: 'plugin.invalid_contribution' })
  registration.revoke()
  await expect(notice.render({ caption: 'Revoked' }, print)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('validates document layout definitions before planning assets or rendering', async () => {
  const registries = createRegistryCatalog(tenant => tenant === 'enabled' ? new Set([manifest.id]) : new Set())
  const registration = createServerContext({ ...manifest, contributes: ['pdfLayouts'] }, registries, new ServiceRegistry())
  const layouts = registration.context.pdfLayouts ?? expect.unreachable('Expected the layout registry')
  const schema = v.strictObject({ title: v.string().min(1) })
  const plan = vi.fn(() => ({ publishedFileIds: ['fl_fixture'], tenantLogo: true, verification: false }))
  const marginsMm = { top: 16, right: 16, bottom: 16, left: 16 }
  const render = vi.fn(({ title }: { title: string }): PdfRenderInput => ({ html: title, paper: 'A4', orientation: 'portrait', marginsMm, assets: {} }))
  const definition = { name: 'designed', definitionSchema: schema, plan, render }
  expect(() => layouts.register({ ...definition, name: 'wrong/name' })).toThrow(
    expect.objectContaining({ code: 'plugin.invalid_contribution' }),
  )
  layouts.register(definition)
  layouts.register({ ...definition, name: 'over-budget', plan: () => ({ ...plan(), publishedFileIds: Array(401).fill('fl_fixture') }) })
  plan.mockClear()
  registration.seal()

  const [layout, overBudget] = await registries.pdfLayouts.forTenant('enabled')
  if (!layout || !overBudget) expect.unreachable('Missing expected layout')
  expect(layout.fullName).toBe(manifest.id + '/designed')
  expect(await registries.pdfLayouts.forTenant('disabled')).toEqual([])
  expect(() => layout.plan({ title: '' })).toThrow(expect.objectContaining({ code: 'validation.document_template' }))
  expect(plan).not.toHaveBeenCalled()
  expect(layout.plan({ title: 'Baskı şablonu' })).toEqual({ publishedFileIds: ['fl_fixture'], tenantLogo: true, verification: false })
  expect(() => overBudget.plan({ title: 'Baskı şablonu' })).toThrow(expect.objectContaining({ code: 'plugin.invalid_contribution' }))

  const source: PdfLayoutRenderSource = {
    values: {}, context: {}, defaultLocale: 'tr', direction: 'ltr', functions: new Map(), assets: {},
    tenant: { name: 'Example' }, form: { title: 'Inventory', version: 1, locale: 'tr' },
    submission: { id: 'example', number: 42, createdAt: '2026-03-16T08:30:12Z', status: 'new', statusLabel: 'Yeni' },
    options: { showEmpty: false, paper: 'A4', orientation: 'portrait', marginsMm },
    readField: () => undefined, readPublishedImage: () => undefined, readFieldImage: () => undefined,
    encodeQr: () => undefined, renderElement: () => '',
  }
  await expect(layout.render({ title: 42 }, source)).rejects.toMatchObject({ code: 'validation.document_template' })
  expect(render).not.toHaveBeenCalled()
  await expect(layout.render({ title: 'Baskı şablonu' }, source)).resolves.toMatchObject({ html: 'Baskı şablonu' })
  const cancel = new AbortController()
  cancel.abort()
  await expect(layout.render({ title: 'İptal' }, { ...source, signal: cancel.signal })).rejects.toMatchObject({ name: 'AbortError' })
  registration.revoke()
  expect(() => layout.plan({ title: 'Kapalı' })).toThrow(denied)
})

test('grants the platform-configured egress fetch only to the core signing plugin', async () => {
  const registries = createRegistryCatalog(() => new Set())
  const egress = async () => new Response('ok')
  const signing = parsePluginManifest({ ...manifest, id: 'signing-pades', trust: 'core', permissions: [] })
  const { context } = createServerContext(signing, registries, new ServiceRegistry(), { publicEgressFetch: egress })
  expect(context.net?.fetch).toBeTypeOf('function')
  const unrelated = createServerContext(manifest, registries, new ServiceRegistry(), { publicEgressFetch: egress })
  expect('net' in unrelated.context).toBe(false)
})
