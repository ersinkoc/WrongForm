import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import { defineFieldType, definePlugin } from '@wrongform/plugin-sdk'
import type { PluginConfigContext, PluginKvContext } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { createTestKernel } from './test-kernel.js'

const owner = definePlugin({
  id: 'test-storage', version: '1.0.0', engine: '*', author: 'Fixture', license: 'MIT', trust: 'platform',
  displayName: { en: 'Storage' }, description: { en: 'Test storage' }, permissions: ['storage:own'],
  entries: { server: './server.ts' }, configScope: 'both', config: v.strictObject({ label: v.string() }),
})
const consumer = definePlugin({
  ...owner, id: 'test-consumer', dependsOn: { [owner.id]: '^1.0.0' }, contributes: ['fields'],
})
const field = defineFieldType({
  name: 'sample', version: 1, kind: 'field', category: 'basic', icon: 'text', label: { en: 'Sample' },
  propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string(), exprType: 'string',
  ai: { description: 'Test field' },
})

test('starts real plugin sessions and isolates fixture configuration, KV and request scope', async () => {
  const first = newId('tnt')
  const second = newId('tnt')
  let now = new Date('2026-06-01T00:00:00Z')
  const order: string[] = []
  let kv: PluginKvContext | undefined
  let sibling: PluginKvContext | undefined
  let config: PluginConfigContext | undefined
  const kernel = await createTestKernel({
    now: () => now,
    plugins: [
      { manifest: consumer, options: { platformConfig: { label: 'Consumer' }, entries: { server(ctx) {
        expect(ctx.services.use('fixture')).toBe('value')
        order.push('consumer setup')
        ctx.fields.register(field)
        sibling = ctx.kv
        ctx.lifecycle.onStop(() => { order.push('consumer stop') })
      } } } },
      { manifest: owner, options: { platformConfig: { label: 'Platform' }, entries: { server(ctx) {
        order.push('owner setup')
        kv = ctx.kv
        config = ctx.config
        ctx.services.provide('fixture', 'value')
        ctx.lifecycle.onStart(() => { order.push('owner start') })
        ctx.lifecycle.onStop(() => { order.push('owner stop') })
      } } } },
    ],
  })
  try {
    expect(order).toEqual(['owner setup', 'consumer setup', 'owner start'])
    expect(kernel.plugins.status(owner.id)).toEqual({ state: 'ready' })
    expect((await kernel.registries.fields.forTenant(first)).map(definition => definition.fullName)).toEqual(['test-consumer/sample'])
    expect(config?.platform()).toEqual({ label: 'Platform' })
    await kernel.configurations.putTenant(owner.id, first, { label: 'First tenant' })
    await kernel.runForTenant(first, async () => {
      expect(kernel.requests.require().now).toEqual(now)
      expect(await config?.forTenant(first)).toEqual({ label: 'First tenant' })
      await expect(config?.forTenant(second)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
      const value = { label: 'first' }
      await kv?.set('sample', value, 10)
      value.label = 'mutated'
      expect(await kv?.get('sample')).toEqual({ label: 'first' })
      expect(await sibling?.get('sample')).toBeNull()
      await expect(kv?.set('wrong', {}, 0)).rejects.toMatchObject({ code: 'validation.plugin_kv' })
    })
    await kernel.runForTenant(second, async () => {
      expect(await config?.forTenant(second)).toEqual({ label: 'Platform' })
      expect(await kv?.get('sample')).toBeNull()
      await kv?.set('sample', 'second')
    })
    now = new Date('2026-06-01T00:00:10Z')
    expect(await kernel.runForTenant(first, () => kv?.get('sample'))).toBeNull()
    expect(await kernel.runForTenant(second, () => kv?.get('sample'))).toBe('second')
    expect(kernel.requests.current()).toBeUndefined()
  } finally {
    await kernel.stop()
  }
  expect(order.slice(3)).toEqual(['consumer stop', 'owner stop'])
  expect(kernel.plugins.status(owner.id)).toEqual({ state: 'stopped' })
  await expect(kernel.runForTenant(first, () => kv?.get('sample'))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('reports an incompatible dependency through the kernel lifecycle', async () => {
  let ran = false
  const kernel = await createTestKernel({ plugins: [
    { manifest: { ...consumer, dependsOn: { [owner.id]: '2.0.0' } }, options: { entries: { server() { ran = true } } } },
    { manifest: owner, options: { platformConfig: { label: 'Platform' }, entries: { server() {} } } },
  ] })
  try {
    expect(kernel.plugins.status(consumer.id)).toMatchObject({ state: 'failed', error: { code: 'plugin.dependency_incompatible' } })
    expect(ran).toBe(false)
  } finally {
    await kernel.stop()
  }
})
