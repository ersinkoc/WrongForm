import { expect, test } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { PluginHost } from './host.js'
import type { PluginRegistration } from './host.js'
import { parsePluginManifest } from './manifest.js'

function fixture() {
  const registries = createRegistryCatalog(() => new Set())
  const services = new ServiceRegistry()
  return { host: new PluginHost(registries, services), registries, services }
}

function plugin(
  id: string,
  setup?: PluginRegistration['setup'],
  dependsOn: Record<string, string> = {},
  trust: 'core' | 'platform' = 'platform',
): PluginRegistration {
  return {
    manifest: parsePluginManifest({
      id, version: '1.0.0', engine: '*', author: 'WrongForm', license: 'MIT', trust, dependsOn,
      displayName: { en: id }, description: { en: id }, contributes: ['fields'], entries: {}, integrity: {},
    }),
    ...(setup ? { setup } : {}),
  }
}

test('runs setup and start in dependency order and stops in reverse order', async () => {
  const { host, registries, services } = fixture()
  const calls: string[] = []
  await host.start([
    plugin('consumer', ctx => {
      calls.push('setup consumer')
      expect(ctx.services.use('provider.service')).toBe(42)
      ctx.lifecycle.onStart(() => {
        calls.push('start consumer')
        expect(() => registries.fields.register('consumer', { name: 'late' })).toThrow(expect.objectContaining({
          code: 'plugin.registry_frozen',
        }))
      })
      ctx.lifecycle.onStop(() => {
        expect(ctx.services.use('provider.service')).toBe(42)
        calls.push('stop consumer')
      })
    }, { provider: '*' }),
    plugin('provider', async ctx => {
      await Promise.resolve()
      calls.push('setup provider')
      ctx.fields?.register({ name: 'one' })
      ctx.services.provide('provider.service', 42)
      ctx.lifecycle.onStart(() => { calls.push('start provider') })
      ctx.lifecycle.onStop(() => { calls.push('stop provider 1') })
      ctx.lifecycle.onStop(() => { calls.push('stop provider 2') })
    }),
    plugin('browser-only'),
  ])
  expect(calls).toEqual(['setup provider', 'setup consumer', 'start provider', 'start consumer'])
  expect(host.status('browser-only')).toEqual({ state: 'ready' })
  expect(host.status('unknown')).toBeUndefined()
  expect(host.status('consumer')).toEqual({ state: 'ready' })
  await host.stop()
  await host.stop()
  expect(calls.slice(-3)).toEqual(['stop consumer', 'stop provider 2', 'stop provider 1'])
  expect(host.status('consumer')).toEqual({ state: 'stopped' })
  expect(registries.fields.list()).toEqual([])
  expect(() => services.use('provider.service')).toThrow()
})

test('isolates setup failures and absent dependencies before calling their consumers', async () => {
  const { host, registries, services } = fixture()
  const broken = new Error('setup failure')
  const calls: string[] = []
  await host.start([
    plugin('broken', ctx => {
      ctx.fields?.register({ name: 'one' })
      ctx.services.provide('broken.service', 42)
      ctx.lifecycle.onStop(() => { calls.push('rollback broken') })
      throw broken
    }),
    plugin('missing', () => { calls.push('setup missing') }, { absent: '*' }),
    plugin('consumer', () => { calls.push('setup consumer') }, { broken: '*' }),
    plugin('independent', () => { calls.push('setup independent') }),
  ])
  expect(calls).toEqual(['rollback broken', 'setup independent'])
  expect(host.status('broken')).toEqual({ state: 'failed', error: broken })
  for (const id of ['missing', 'consumer']) {
    expect(host.status(id)).toEqual({
      state: 'failed', error: expect.objectContaining({ code: 'plugin.dependency_unavailable' }),
    })
  }
  expect(host.status('independent')).toEqual({ state: 'ready' })
  expect(registries.fields.list()).toEqual([])
  expect(() => services.use('broken.service')).toThrow()
  await host.stop()
})

test('isolates start failures and cleans up their prepared consumers', async () => {
  const { host, registries } = fixture()
  const calls: string[] = []
  await host.start([
    plugin('provider', ctx => {
      ctx.services.provide('provider.service', 42)
      ctx.lifecycle.onStart(() => { throw new Error('start failure') })
      ctx.lifecycle.onStop(() => { calls.push('stop provider') })
    }),
    plugin('consumer', ctx => {
      ctx.fields?.register({ name: 'one' })
      ctx.lifecycle.onStart(() => { calls.push('start consumer') })
      ctx.lifecycle.onStop(() => {
        expect(ctx.services.use('provider.service')).toBe(42)
        calls.push('stop consumer')
      })
    }, { provider: '*' }),
  ])
  expect(calls).toEqual(['stop consumer', 'stop provider'])
  expect(host.status('consumer')).toMatchObject({ state: 'failed', error: { code: 'plugin.dependency_unavailable' } })
  expect(registries.fields.list()).toEqual([])
  await host.stop()
})

test.each(['setup', 'start'] as const)('rejects a core %s failure and cleans up earlier registrations', async stage => {
  const { host, registries } = fixture()
  const calls: string[] = []
  const fail = () => { throw new Error('core failure') }
  await expect(host.start([
    plugin('provider', ctx => {
      ctx.fields?.register({ name: 'one' })
      ctx.lifecycle.onStart(() => { calls.push('start provider') })
      ctx.lifecycle.onStop(() => { calls.push('stop provider') })
    }),
    plugin('core-failure', ctx => {
      ctx.lifecycle.onStop(() => { calls.push('stop core') })
      if (stage === 'setup') fail()
      ctx.lifecycle.onStart(fail)
    }, {}, 'core'),
    plugin('unrelated', ctx => {
      calls.push('setup unrelated')
      ctx.lifecycle.onStart(() => { calls.push('start unrelated') })
      ctx.lifecycle.onStop(() => { calls.push('stop unrelated') })
    }),
  ])).rejects.toMatchObject({ code: 'plugin.core_failed', cause: expect.objectContaining({ message: 'core failure' }) })
  expect(calls).toEqual(stage === 'setup'
    ? ['stop core', 'stop provider']
    : ['setup unrelated', 'start provider', 'stop unrelated', 'stop core', 'stop provider'])
  expect(registries.fields.list()).toEqual([])
})

test('rejects duplicate plugins and dependency cycles before setup', async () => {
  const setup = () => { throw new Error('Unexpected setup') }
  await expect(fixture().host.start([
    plugin('cycle-one', setup, { 'cycle-two': '*' }),
    plugin('cycle-two', setup, { 'cycle-one': '*' }),
  ])).rejects.toThrow(/circular dependency.*cycle-one.*cycle-two/i)
  await expect(fixture().host.start([plugin('duplicate'), plugin('duplicate')])).rejects.toMatchObject({
    code: 'plugin.duplicate_installation',
  })
})

test('finishes cleanup after stop callback failures', async () => {
  const { host, registries } = fixture()
  const calls: string[] = []
  await host.stop()
  await host.start([plugin('example-plugin', ctx => {
    ctx.fields?.register({ name: 'one' })
    ctx.lifecycle.onStop(() => { calls.push('stop') })
    ctx.lifecycle.onStop(() => { throw new Error('stop failure') })
  })])
  await expect(host.start([])).rejects.toMatchObject({ code: 'plugin.host_state' })
  await expect(host.stop()).rejects.toThrow(AggregateError)
  expect(calls).toEqual(['stop'])
  expect(registries.fields.list()).toEqual([])
  await host.stop()
})

test('retains startup and cleanup errors after aborting a core installation', async () => {
  const { host, registries } = fixture()
  const cleanupError = new Error('cleanup failure')
  const setupError = new Error('setup failure')
  await expect(host.start([
    plugin('provider', ctx => {
      ctx.fields?.register({ name: 'one' })
      ctx.lifecycle.onStop(() => { throw cleanupError })
    }),
    plugin('core-failure', () => { throw setupError }, { provider: '*' }, 'core'),
  ])).rejects.toMatchObject({
    errors: [
      expect.objectContaining({ code: 'plugin.core_failed', cause: setupError }),
      cleanupError,
    ],
  })
  expect(registries.fields.list()).toEqual([])
  expect(host.status('provider')).toEqual({ state: 'stopped' })
  expect(host.status('core-failure')).toEqual({ state: 'failed', error: setupError })
})
