import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { createWrongformKernel, EventProcessor, newId } from './index.js'
import type { DatabasePool, DatabasePools, PluginDiscoveryOptions, PluginJobQueue } from './index.js'

const workspaces: string[] = []

interface TestPlugin {
  readonly id: string
  readonly code: string
  readonly trust?: 'core' | 'platform'
  readonly engine?: string
  readonly dependsOn?: Record<string, string>
  readonly permissions?: readonly string[]
  readonly contributes?: readonly string[]
  readonly configScope?: 'platform'
  readonly runtime?: string
}

async function bootFixture(plugins: readonly TestPlugin[]) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-kernel-'))
  workspaces.push(directory)
  const trace = join(directory, 'trace')
  const installations: PluginDiscoveryOptions['plugins'][number][] = []
  const lock: Record<string, unknown> = {}
  const corePackages = new Map<string, string>()
  const version = '1.2.0'
  async function rebuild(plugin: TestPlugin) {
    const { id, code, trust = 'platform', engine = '*' } = plugin
    const packageName = `@fixture/${id}`
    const root = join(directory, 'node_modules', packageName)
    const dist = join(root, 'dist')
    await mkdir(dist, { recursive: true })
    const source = `import { appendFileSync } from 'node:fs';\nconst log = message => appendFileSync(${JSON.stringify(trace)}, message + '\\n');\n${code}`
    const integrity = `sha256-${createHash('sha256').update(source).digest('base64')}`
    const manifest = {
      id, trust, engine, version, dependsOn: plugin.dependsOn ?? {}, displayName: { en: id },
      description: { en: id }, author: 'WrongForm', license: 'MIT', contributes: plugin.contributes ?? ['fields'],
      permissions: plugin.permissions ?? [],
      ...(plugin.configScope ? { configScope: plugin.configScope, config: { type: 'object' } } : {}),
      entries: { server: './server.js', ...(plugin.runtime === undefined ? {} : { runtime: './runtime.js' }) },
      integrity: {
        server: integrity,
        ...(plugin.runtime === undefined ? {} : { runtime: `sha256-${createHash('sha256').update(plugin.runtime).digest('base64')}` }),
      },
    }
    await Promise.all([
      writeFile(join(root, 'package.json'), JSON.stringify({ name: packageName, version, type: 'module' })),
      writeFile(join(dist, 'plugin.json'), JSON.stringify(manifest)),
      writeFile(join(dist, 'server.js'), source),
      ...(plugin.runtime === undefined ? [] : [writeFile(join(dist, 'runtime.js'), plugin.runtime)]),
    ])
  }
  for (const { id, trust = 'platform', permissions = [] } of plugins) {
    const packageName = `@fixture/${id}`
    installations.push({ id, trust, version, package: packageName })
    if (trust === 'core') corePackages.set(id, packageName)
    lock[id] = { trust, version, package: packageName, permissions }
  }
  await Promise.all(plugins.map(rebuild))
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock }))
  return {
    trace,
    rebuild,
    options: {
      directory, plugins: installations, corePackages, enabledPluginIds: () => new Set(['consumer']),
      hookLogger: { warn() {}, error() {} },
    },
  }
}

afterEach(async () => {
  await Promise.all(workspaces.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

const notificationFixture = `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
  export default ctx => {
    ctx.notifyChannels.register({ name: 'email', configSchema: v.strictObject({ from: v.email() }),
      recipientSchema: v.email(), async send(message, config, scope) {
        log(JSON.stringify({ message, config, tenantId: scope.tenantId }));
        return { providerId: 'fixture' };
      },
    });
    ctx.lifecycle.onStop(() => log('stopped'));
  };`

test('delivers platform notifications through the selected core plugin', async () => {
  const fixture = {
    id: 'notify-fixture', trust: 'core', contributes: ['notifyChannels'], code: notificationFixture,
  } as const
  const { options, trace, rebuild } = await bootFixture([fixture])
  const controller = new AbortController()
  const selection = { name: 'notify-fixture/email', config: { from: 'sender@example.test' }, signal: controller.signal }
  const kernel = await createWrongformKernel({ ...options, development: true, platformNotificationChannel: selection })
  try {
    const notify = kernel.platformNotify ?? expect.unreachable('Expected platform notifications')
    const message = { to: 'recipient@example.test', template: 'invite', data: {} }
    await expect(notify.send(message)).resolves.toEqual({ providerId: 'fixture' })
    const sent = JSON.parse((await readFile(trace, 'utf8')).trim())
    expect(sent).toEqual({ message: { ...message, locale: 'en' }, config: selection.config, tenantId: null })
    await expect(notify.send({ ...message, to: 'invalid-address' })).rejects.toMatchObject({
      code: 'validation.notification', details: undefined, cause: undefined,
    })
    await expect(notify.send({ ...message, channel: 'other/email' })).rejects.toMatchObject({ code: 'plugin.unavailable' })
    await rebuild({ ...fixture, code: notificationFixture.replace("providerId: 'fixture'", "providerId: 'reloaded'") })
    await kernel.reloadPlugin(fixture.id)
    await expect(notify.send({ ...message, channel: selection.name, locale: 'tr' })).resolves.toEqual({ providerId: 'reloaded' })
    controller.abort()
    await expect(notify.send(message)).rejects.toMatchObject({ name: 'AbortError' })
    const lines = (await readFile(trace, 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(3)
    expect(JSON.parse(lines[2] ?? '')).toMatchObject({ message: { locale: 'tr' } })
  } finally {
    await kernel.stop()
  }
})

test('resolves deferred notification settings for readiness and each delivery', async () => {
  const { options, trace } = await bootFixture([{
    id: 'notify-fixture', trust: 'core', contributes: ['notifyChannels'], code: notificationFixture,
  }])
  let config: unknown
  const resolveConfig = vi.fn(async () => config)
  const controller = new AbortController()
  const kernel = await createWrongformKernel({
    ...options, platformNotificationChannel: { name: 'notify-fixture/email', resolveConfig, signal: controller.signal },
  })
  try {
    const notify = kernel.platformNotify ?? expect.unreachable('Expected platform notifications')
    expect(resolveConfig).not.toHaveBeenCalled()
    const message = { to: 'recipient@example.test', template: 'invite', data: {} }
    await expect(kernel.platformNotificationsAvailable()).resolves.toBe(false)
    await expect(notify.send(message)).rejects.toMatchObject({ code: 'plugin.unavailable' })
    config = { from: 'invalid-address' }
    await expect(kernel.platformNotificationsAvailable()).resolves.toBe(false)
    await expect(notify.send(message)).rejects.toMatchObject({
      code: 'validation.notification', details: undefined, cause: undefined,
    })
    config = { from: 'first@example.test' }
    await expect(kernel.platformNotificationsAvailable()).resolves.toBe(true)
    await notify.send(message)
    config = { from: 'updated@example.test' }
    await notify.send(message)
    let complete!: (value: unknown) => void
    const pendingConfig = new Promise<unknown>(resolve => { complete = resolve })
    resolveConfig.mockImplementationOnce(() => pendingConfig)
    const pendingSend = notify.send(message)
    controller.abort()
    complete(config)
    await expect(pendingSend).rejects.toMatchObject({ name: 'AbortError' })
    await expect(kernel.platformNotificationsAvailable()).resolves.toBe(false)
    const lines = (await readFile(trace, 'utf8')).trim().split('\n')
    expect(lines.map(line => JSON.parse(line))).toEqual([
      { message: { ...message, locale: 'en' }, config: { from: 'first@example.test' }, tenantId: null },
      { message: { ...message, locale: 'en' }, config, tenantId: null },
    ])
  } finally { await kernel.stop() }
})

test('rejects a core notification contribution without a complete definition', async () => {
  const { options } = await bootFixture([{
    id: 'notify-fixture', trust: 'core', contributes: ['notifyChannels'],
    code: "export default ctx => ctx.notifyChannels.register({ name: 'email' });",
  }])
  await expect(createWrongformKernel(options)).rejects.toMatchObject({
    code: 'plugin.core_failed', cause: { code: 'plugin.invalid_contribution' },
  })
})

test('keeps the injected platform notification facade authoritative', async () => {
  const { options } = await bootFixture([])
  const platformNotify = { async send() { return { providerId: 'injected' } } }
  const kernel = await createWrongformKernel({
    ...options, platformNotify, platformNotificationChannel: { name: 'notify-fixture/email', config: {} },
  })
  try {
    expect(kernel.platformNotify).toBe(platformNotify)
  } finally {
    await kernel.stop()
  }
})

test('selects a core SMS channel independently of platform email', async () => {
  const smsFixture = notificationFixture.replace("name: 'email'", "name: 'sms'")
    .replace('recipientSchema: v.email()', 'recipientSchema: v.string().startsWith("+")')
  const { options, trace } = await bootFixture([
    { id: 'email-fixture', trust: 'core', contributes: ['notifyChannels'], code: notificationFixture },
    { id: 'sms-fixture', trust: 'core', contributes: ['notifyChannels'], code: smsFixture },
  ])
  const emailSelection = { name: 'email-fixture/email', config: { from: 'mail@example.test' } }
  const smsSelection = { name: 'sms-fixture/sms', config: { from: 'sms@example.test' } }
  const kernel = await createWrongformKernel({ ...options, platformNotificationChannel: emailSelection, platformSmsChannel: smsSelection })
  try {
    const email = kernel.platformNotify ?? expect.unreachable('Missing email selection')
    const sms = kernel.platformSms ?? expect.unreachable('Missing SMS selection')
    await expect(sms.ready()).resolves.toBe(true)
    await expect(email.send({ to: 'recipient@example.test', template: 'invite', data: {} })).resolves.toEqual({ providerId: 'fixture' })
    const code = { to: '+15005550006', template: 'form-verification-code', locale: 'tr', data: { code: '042802' } }
    await expect(email.send({ ...code, channel: smsSelection.name })).rejects.toMatchObject({ code: 'plugin.unavailable' })
    await expect(sms.notify.send(code)).resolves.toEqual({ providerId: 'fixture' })
    const sent = (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as unknown)
    expect(sent).toMatchObject([
      { message: { to: 'recipient@example.test', template: 'invite' }, config: emailSelection.config },
      { message: code, config: smsSelection.config },
    ])
  } finally { await kernel.stop() }
})

test.each([
  ['platform provider', 'platform', 'notify-fixture/email', { from: 'sender@example.test' }, 'plugin.unavailable'],
  ['missing contribution', 'core', 'notify-fixture/missing', { from: 'sender@example.test' }, 'plugin.unavailable'],
  ['invalid settings', 'core', 'notify-fixture/email', { from: 'invalid-address' }, 'validation.notification'],
] as const)('rejects %s and stops the loaded provider during startup', async (_name, trust, name, config, code) => {
  const { options, trace } = await bootFixture([{
    id: 'notify-fixture', trust, contributes: ['notifyChannels'], code: notificationFixture,
  }])
  await expect(createWrongformKernel({ ...options, platformNotificationChannel: { name, config } }))
    .rejects.toMatchObject({ code, details: undefined, cause: undefined })
  expect((await readFile(trace, 'utf8')).trim()).toBe('stopped')
})

test('lists enabled ready client bundles and verifies served bytes against the active distribution', async () => {
  const runtime = 'export const label = "first"'
  const plugin = { id: 'demo-client', code: 'export default () => {}', runtime } as const
  const { options, rebuild } = await bootFixture([
    plugin,
    { id: 'broken-client', code: 'export default () => { throw new Error("Setup error") }', runtime },
  ])
  const kernel = await createWrongformKernel({
    ...options,
    development: true,
    enabledPluginIds: tenant => new Set(tenant === 'enabled' ? ['demo-client', 'broken-client'] : []),
  })
  const integrity = `sha256-${createHash('sha256').update(runtime).digest('base64')}`
  const bytes = { pluginId: 'demo-client', version: '1.2.0', entry: 'runtime', integrity, trust: 'platform' }
  try {
    expect(await kernel.listClientBundles('disabled')).toEqual([])
    expect(await kernel.listClientBundles('enabled')).toEqual([bytes])
    expect(await kernel.readClientBundle('demo-client', '1.2.0', 'runtime')).toEqual({ ...bytes, bytes: Buffer.from(runtime) })
    expect(await kernel.readClientBundle('demo-client', '1.2.0', 'server')).toBeUndefined()
    expect(await kernel.readClientBundle('demo-client', '1.1.0', 'runtime')).toBeUndefined()
    expect(await kernel.readClientBundle('broken-client', '1.2.0', 'runtime')).toBeUndefined()
    const changed = 'export const label = "second"'
    await rebuild({ ...plugin, runtime: changed })
    await expect(kernel.readClientBundle('demo-client', '1.2.0', 'runtime')).rejects.toMatchObject({ code: 'plugin.integrity_mismatch' })
    await kernel.reloadPlugin('demo-client')
    const [refreshed] = await kernel.listClientBundles('enabled')
    expect(refreshed?.integrity).not.toBe(integrity)
    expect(await kernel.readClientBundle('demo-client', '1.2.0', 'runtime')).toEqual({ ...refreshed, bytes: Buffer.from(changed) })
  } finally {
    await kernel.stop()
  }
  expect(await kernel.listClientBundles('enabled')).toEqual([])
  expect(await kernel.readClientBundle('demo-client', '1.2.0', 'runtime')).toBeUndefined()
})

test('loads the actual server modules in dependency order and isolates platform failures', async () => {
  const untouched = 'log("unexpected"); export default () => {}'
  const { options, trace } = await bootFixture([
    {
      id: 'consumer', dependsOn: { provider: '^1.0.0' },
      code: 'log("consumer import"); export default ctx => { ctx.fields.register({ name: ctx.services.use("provider.name") }); log("consumer setup") }',
    },
    { id: 'needs-invalid', dependsOn: { 'invalid-engine': '*' }, code: untouched },
    { id: 'invalid-engine', engine: '>=10.0.0', code: untouched },
    { id: 'invalid-dep', dependsOn: { provider: '^2.0.0' }, code: untouched },
    { id: 'invalid-export', code: 'export default { setup() {} }' },
    { id: 'import-failure', code: 'throw Error("broken module")' },
    {
      id: 'provider', engine: '>=0.9.0 <2.0.0',
      code: 'log("provider import"); export default ctx => { ctx.services.provide("provider.name", "field"); log("provider setup") }',
    },
  ])
  const kernel = await createWrongformKernel({
    ...options, plugins: [...options.plugins, { id: 'unlocked', package: '@fixture/unlocked', version: '1.2.0', trust: 'platform' }],
  })
  try {
    expect(await readFile(trace, 'utf8')).toBe('provider import\nprovider setup\nconsumer import\nconsumer setup\n')
    expect((await kernel.registries.fields.forTenant('tenant')).map(field => field.fullName)).toEqual(['consumer/field'])
    expect(kernel.plugins.status('consumer')).toEqual({ state: 'ready' })
    for (const [id, code] of [
      ['needs-invalid', 'plugin.dependency_unavailable'], ['invalid-engine', 'plugin.engine_incompatible'],
      ['invalid-dep', 'plugin.dependency_incompatible'], ['unlocked', 'plugin.lock_mismatch'],
      ['invalid-export', 'plugin.invalid_server_entry'], ['import-failure', 'plugin.server_import_failed'],
    ] as const) {
      expect(kernel.plugins.status(id)).toMatchObject({ state: 'failed', error: { code } })
    }
  } finally {
    await kernel.stop()
  }
  expect(kernel.registries.fields.list()).toEqual([])
})

test('a failed core compatibility check rejects startup before running any module', async () => {
  const code = 'log("unexpected"); export default () => {}'
  const { trace, options } = await bootFixture([
    { id: 'independent', code },
    { id: 'core-example', code, trust: 'core', engine: '>=10.0.0' },
  ])
  await expect(createWrongformKernel(options)).rejects.toMatchObject({ code: 'plugin.engine_incompatible' })
  await expect(readFile(trace)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('a compatible version cycle rejects before evaluating modules', async () => {
  const code = 'log("unexpected"); export default () => {}'
  const { trace, options } = await bootFixture([
    { id: 'first', code, dependsOn: { second: '*' } },
    { id: 'second', code, dependsOn: { first: '*' } },
  ])
  await expect(createWrongformKernel(options)).rejects.toThrow(/circular dependency/i)
  await expect(readFile(trace)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('startup waits for the migration transaction before evaluating server modules', async () => {
  const { options, trace } = await bootFixture([
    { id: 'boot-plugin', code: 'log("module loaded"); export default () => {}' },
  ])
  const seen: string[] = []
  const installationPool: DatabasePool = {
    async query() { throw new Error('Migrations must run in a transaction') },
    async close() {},
    async transaction(run) {
      const result = await run({
        async query(statement) {
          if (statement.includes('to_regclass')) return [{ present: false }]
          if (statement.startsWith('INSERT INTO core.schema_migrations')) seen.push('recorded')
          return []
        },
      })
      await expect(readFile(trace)).rejects.toMatchObject({ code: 'ENOENT' })
      seen.push('committed')
      return result
    },
  }
  const kernel = await createWrongformKernel({ ...options, installationPool })
  try {
    const migrations = seen.slice(0, -1)
    expect(migrations.length).toBeGreaterThan(0)
    expect(migrations.every(step => step === 'recorded')).toBe(true)
    expect(seen.at(-1)).toBe('committed')
    expect(await readFile(trace, 'utf8')).toBe('module loaded\n')
  } finally {
    await kernel.stop()
  }
})

test('activates approved event subscriptions from the installed plugin and removes them on shutdown', async () => {
  const { options, trace } = await bootFixture([{
    id: 'core-listener', trust: 'core', permissions: ['events:subscribe:tenant.created'],
    code: 'export default ctx => ctx.events.on("tenant.created", (event, scope) => log(scope.tenantId + ":" + event.subject.id), { consumer: "consume" })',
  }])
  const database: DatabasePools = {
    async withTenant() { throw new Error('Expected a platform event') },
    withPlatform(_operation, run) { return run({ async query() { return [{ event_id: 'reserved' }] } }) },
    async close() {},
  }
  const kernel = await createWrongformKernel({ ...options, database })
  try {
    const { outbox, consumers } = kernel.events
    expect(outbox).toBeDefined()
    const processor = new EventProcessor(outbox ?? expect.unreachable('Expected an outbox'), consumers)
    expect(await processor.consume('core-listener.consume', {
      id: newId('evt'), occurredAt: new Date().toISOString(), correlationId: newId('req'),
      tenantId: null, type: 'tenant.created', version: 1, actor: { type: 'system', id: null },
      subject: { type: 'tenant', id: 'fixture' }, data: { slug: 'demo', planId: 'development' },
    })).toBe('consumed')
    expect(await readFile(trace, 'utf8')).toBe('null:fixture\n')
  } finally {
    await kernel.stop()
  }
  expect(kernel.events.consumers.list()).toEqual([])
})

test('installs the job facade only for an approved contribution and revokes cached enqueue on shutdown', async () => {
  const send = vi.fn<PluginJobQueue['send']>().mockResolvedValue('job_fixture')
  const jobQueue: PluginJobQueue = {
    send, async ensurePluginQueue() {}, async work() { return async () => {} },
    async configureCron() {}, async listCronQueues() { return [] }, async writeCronJobs() {},
  }
  const { options } = await bootFixture([{
    id: 'job-worker', trust: 'core', contributes: ['jobs'], permissions: ['jobs'],
    code: `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
      export default ctx => {
        ctx.jobs.define('queued', v.strictObject({}), () => {});
        ctx.services.provide('job-worker.enqueue', ctx.jobs.enqueue);
      }`,
  }, {
    id: 'no-approval', contributes: ['jobs'],
    code: 'export default ctx => { void ctx.jobs }',
  }])
  const kernel = await createWrongformKernel({ ...options, jobQueue })
  const enqueue = kernel.services.use('job-worker.enqueue')
  if (typeof enqueue !== 'function') expect.unreachable('Expected an enqueue callback')
  try {
    expect(kernel.plugins.status('no-approval')).toMatchObject({ state: 'failed', error: { code: 'plugin.permission_denied' } })
    expect(kernel.registries.jobs.list().map(job => job.queueName)).toEqual(['job-worker.queued'])
    const id = await kernel.requests.run({
      tenantId: null, requestId: 'fixture', now: new Date(), locale: 'en', actor: { kind: 'system' },
      permissions: { tenant: new Set(), workspaces: new Map() },
    }, () => enqueue('queued', {}))
    expect(id).toBe('job_fixture')
    expect(send).toHaveBeenCalledExactlyOnceWith('job-worker.queued',
      { kind: 'run', tenantId: null, requestId: 'fixture', payload: {} },
      { singletonKey: expect.stringMatching(/^unique:/) })
  } finally {
    await kernel.stop()
  }
  await expect(enqueue('queued', {})).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  expect(kernel.registries.jobs.list()).toEqual([])
})

test('loads a runtime configuration schema before setting up an installed plugin', async () => {
  const { options, trace } = await bootFixture([{
    id: 'configured', configScope: 'platform',
    code: `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
      export const configSchema = v.strictObject({ label: v.string(), timeout: v.number().default(20) });
      export default ctx => log(JSON.stringify(ctx.config.platform()));`,
  }, {
    id: 'missing-schema', configScope: 'platform',
    code: 'export default () => log("Unexpected setup");',
  }])
  const kernel = await createWrongformKernel({ ...options, platformPluginConfig: { configured: { label: 'fixture' } } })
  try {
    expect(await readFile(trace, 'utf8')).toBe('{"label":"fixture","timeout":20}\n')
    expect(kernel.plugins.status('missing-schema')).toMatchObject({ state: 'failed', error: { code: 'plugin.invalid_config_schema' } })
  } finally {
    await kernel.stop()
  }
})
test('reloads a provider and its consumers in development without restarting unrelated plugins', async () => {
  const provider = (value: string, dependsOn?: Record<string, string>): TestPlugin => ({
    id: 'provider',
    ...(dependsOn ? { dependsOn } : {}),
    code: `log('import ${value}')
      export default ctx => {
        ctx.services.provide('provider.name', '${value}')
        ctx.services.provide('provider.register', ctx.fields.register)
        ctx.fields.register({ name: '${value}' })
        ctx.lifecycle.onStop(() => log('stop ${value}'))
      }`,
  })
  const { options, trace, rebuild } = await bootFixture([
    {
      id: 'consumer', dependsOn: { provider: '*' },
      code: `export default ctx => {
        const value = ctx.services.use('provider.name')
        ctx.fields.register({ name: value })
        ctx.lifecycle.onStart(() => log('start consumer ' + value))
        ctx.lifecycle.onStop(() => log('stop consumer ' + ctx.services.use('provider.name')))
      }`,
    },
    provider('before'),
    { id: 'independent', code: `export default ctx => {
      ctx.lifecycle.onStart(() => log('start independent'))
      ctx.lifecycle.onStop(() => log('stop independent'))
    }` },
  ])
  const kernel = await createWrongformKernel({ ...options, development: true })
  try {
    const oldRegister = kernel.services.use('provider.register')
    const original = await readFile(trace, 'utf8')
    await rebuild(provider('would-cycle', { consumer: '*' }))
    await expect(kernel.reloadPlugin('provider')).rejects.toThrow(/circular dependency/i)
    expect(await readFile(trace, 'utf8')).toBe(original)
    expect(kernel.services.use('provider.name')).toBe('before')

    await rebuild(provider('after'))
    await kernel.reloadPlugin('provider')
    expect((await readFile(trace, 'utf8')).slice(original.length)).toBe(
      'stop consumer before\nstop before\nimport after\nstart consumer after\n',
    )
    expect(kernel.registries.fields.list().map(field => field.fullName)).toEqual(['provider/after', 'consumer/after'])
    expect(kernel.plugins.status('consumer')).toEqual({ state: 'ready' })
    expect(kernel.plugins.status('independent')).toEqual({ state: 'ready' })
    expect(oldRegister).toEqual(expect.any(Function))
    if (typeof oldRegister === 'function') {
      expect(() => oldRegister({ name: 'late' })).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
    }
    expect(() => kernel.registries.fields.register('independent', { name: 'late' })).toThrow(
      expect.objectContaining({ code: 'plugin.registry_frozen' }),
    )
    await expect(kernel.reloadPlugin('unknown')).rejects.toMatchObject({ code: 'plugin.not_found' })
  } finally {
    await kernel.stop()
  }
})

test('production rejects reload and development keeps an existing plugin if new bytes fail verification', async () => {
  const { options } = await bootFixture([
    { id: 'example-plugin', code: 'export default ctx => ctx.fields.register({ name: "active" })' },
  ])
  const production = await createWrongformKernel(options)
  try {
    await expect(production.reloadPlugin('example-plugin')).rejects.toMatchObject({ code: 'plugin.reload_disabled' })
  } finally {
    await production.stop()
  }
  const development = await createWrongformKernel({ ...options, development: true })
  try {
    await writeFile(join(options.directory, 'node_modules/@fixture/example-plugin/dist/server.js'), 'export default () => {}')
    await expect(development.reloadPlugin('example-plugin')).rejects.toMatchObject({ code: 'plugin.integrity_mismatch' })
    expect(development.registries.fields.get('example-plugin/active')).toBeDefined()
  } finally {
    await development.stop()
  }
})

test('a core reload failure closes the kernel and clears active contributions', async () => {
  const core: TestPlugin = {
    id: 'core-example', trust: 'core', code: 'export default ctx => ctx.fields.register({ name: "core-field" })',
  }
  const { options, rebuild, trace } = await bootFixture([
    core,
    { id: 'independent', code: 'export default ctx => { ctx.fields.register({ name: "field" }); ctx.lifecycle.onStop(() => log("stop independent")) }' },
  ])
  const kernel = await createWrongformKernel({ ...options, development: true })
  await rebuild({ ...core, code: 'export default () => { throw Error("core setup failed") }' })
  await expect(kernel.reloadPlugin(core.id)).rejects.toMatchObject({ code: 'plugin.core_failed' })
  expect(await readFile(trace, 'utf8')).toBe('stop independent\n')
  expect(kernel.registries.fields.list()).toEqual([])
  expect(kernel.plugins.status('independent')).toEqual({ state: 'stopped' })
  await expect(kernel.reloadPlugin(core.id)).rejects.toMatchObject({ code: 'plugin.host_state' })
  await kernel.stop()
})

test('only approved setup hooks run for enabled tenants and their registrations follow reload and stop', async () => {
  const redact = (value: string): TestPlugin => ({
    id: 'redactor', permissions: ['hooks:audit.redact'],
    code: `export default ctx => ctx.hooks.on('audit.redact', ({ entry }) => ({
      entry: { ...entry, label: '${value}' },
    }))`,
  })
  const { options, rebuild } = await bootFixture([
    redact('before'),
    { id: 'out-of-scope', code: `export default ctx => ctx.hooks.on('audit.redact', () => ({
      entry: { label: 'denied' },
    }))` },
    { id: 'failed-plugin', permissions: ['hooks:audit.redact'], code: `export default ctx => {
      ctx.hooks.on('audit.redact', () => ({ entry: { label: 'failed plugin' } }), { priority: 200 })
      throw Error('setup failed')
    }` },
  ])
  const kernel = await createWrongformKernel({
    ...options, development: true,
    enabledPluginIds: tenant => new Set(tenant === 'tenant-a' ? ['redactor', 'out-of-scope', 'failed-plugin'] : []),
  })
  const input = { entry: { label: 'private' } }
  const run = (tenantId: string) => kernel.hooks.run('audit.redact', input, { tenantId })
  try {
    expect(kernel.plugins.status('out-of-scope')).toMatchObject({ state: 'failed', error: { code: 'plugin.permission_denied' } })
    expect(kernel.plugins.status('failed-plugin')).toMatchObject({ state: 'failed' })
    await expect(run('tenant-b')).resolves.toBe(input)
    await expect(run('tenant-a')).resolves.toEqual({ entry: { label: 'before' } })
    await rebuild(redact('after'))
    await kernel.reloadPlugin('redactor')
    await expect(run('tenant-a')).resolves.toEqual({ entry: { label: 'after' } })
  } finally {
    await kernel.stop()
  }
  await expect(run('tenant-a')).resolves.toBe(input)
})
