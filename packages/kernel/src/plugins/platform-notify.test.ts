import { v } from '@oxog/vld'
import type { NotifyChannelDef } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { Registry } from '../registry/registry.js'
import { createPlatformNotify } from './platform-notify.js'

test('routes platform mail through the selected registered channel with validated fields', async () => {
  const channels = new Registry<NotifyChannelDef>(() => new Set())
  const send = vi.fn(async () => ({ providerId: 'message' }))
  channels.register('sample', {
    name: 'email', configSchema: v.strictObject({ from: v.email() }), recipientSchema: v.email(), send,
  })
  const config = { from: 'origin@example.test' }
  const controller = new AbortController()
  const notify = createPlatformNotify(channels, { name: 'sample/email', config, signal: controller.signal })
  const payload = { to: 'recipient@example.test', template: 'invite', data: {} }
  expect(await notify.send(payload)).toEqual({ providerId: 'message' })
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...payload, locale: 'en' }, config, { tenantId: null, signal: controller.signal })
  await expect(notify.send({ ...payload, channel: 'other/email' })).rejects.toMatchObject({ code: 'plugin.unavailable' })
  await expect(notify.send({ ...payload, to: 'invalid-address' })).rejects.toMatchObject({
    code: 'validation.notification', details: undefined, cause: undefined,
  })
  controller.abort()
  await expect(notify.send(payload)).rejects.toMatchObject({ name: 'AbortError' })
  expect(send).toHaveBeenCalledTimes(1)
})

test('still rejects an absent configured provider', async () => {
  const channels = new Registry<NotifyChannelDef>(() => new Set())
  const notify = createPlatformNotify(channels, { name: 'sample/email', config: {} })
  await expect(notify.send({ template: 'invite', to: 'recipient@example.test', data: {} }))
    .rejects.toMatchObject({ code: 'plugin.unavailable' })
})
