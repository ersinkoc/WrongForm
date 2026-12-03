import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createFormEmailSender, createSmtpRelayPolicy } from './form-email-delivery.js'

const tenantId = 'tnt_00000000000000000000000001'
const content = { subject: 'Response received', text: 'Response #1', html: '<p>Response #1</p>' }
const message = { to: 'recipient@example.test', locale: 'en', template: 'form-receipt', data: {}, content }
const signal = new AbortController().signal

function fixture(config: unknown, tenantRelays: readonly string[] = []) {
  const query = vi.fn<SqlExecutor['query']>(async () => config === undefined ? [] : [{ config }])
  const transaction = { query }
  const scope = { transaction, tenantId, signal }
  const platform = { send: vi.fn(async () => ({ providerId: 'platform-fixture' })) }
  const secrets = { getWithin: vi.fn(async () => JSON.stringify({
    relay: 'smtps://relay.example.test:465', username: 'name+label@example.test', password: 'fixture%pass:word',
  })) }
  const provider = {
    name: 'email',
    pluginId: 'notify-smtp',
    fullName: 'notify-smtp/email',
    configSchema: v.strictObject({ url: v.string().min(1), from: v.string().min(1) }),
    recipientSchema: v.email(),
    send: vi.fn(async () => ({ providerId: 'tenant-fixture' })),
  }
  const requireRelay = createSmtpRelayPolicy(tenantRelays, async () => 'smtp://platform.example.test:587')
  const send = createFormEmailSender({ provider: () => provider, platform, secrets, requireRelay })
  return { send, scope, platform, provider, secrets }
}

test('preserves the platform route when the tenant has no enabled override', async () => {
  for (const config of [undefined, {}]) {
    const { send, scope, platform, provider, secrets } = fixture(config)
    await send(scope, message)
    expect(platform.send).toHaveBeenCalledExactlyOnceWith(message)
    expect(provider.send).not.toHaveBeenCalled()
    expect(secrets.getWithin).not.toHaveBeenCalled()
  }
})

test('uses the tenant sender, relay and secret within the delivery transaction', async () => {
  const { send, scope, platform, provider, secrets } = fixture({ smtp: {
    relay: 'smtps://relay.example.test:465', from: 'team@example.test', username: 'name+label@example.test',
  } }, ['smtps://relay.example.test'])
  await send(scope, message)
  expect(platform.send).not.toHaveBeenCalled()
  expect(secrets.getWithin).toHaveBeenCalledExactlyOnceWith(scope.transaction, { tenantId, owner: 'notify-smtp', name: 'smtp-password' })
  expect(provider.send).toHaveBeenCalledExactlyOnceWith(message, {
    url: 'smtps://name%2Blabel%40example.test:fixture%25pass%3Aword@relay.example.test:465',
    from: 'team@example.test',
  }, { tenantId, signal })
})

test('accepts a sender override on the default relay without altering platform email', async () => {
  const { send, scope, platform, provider, secrets } = fixture({ smtp: { relay: 'smtp://platform.example.test', from: 'local@example.test' } })
  await send(scope, message)
  expect(provider.send).toHaveBeenCalledExactlyOnceWith(message, { url: 'smtp://platform.example.test', from: 'local@example.test' }, { tenantId, signal })
  expect(platform.send).not.toHaveBeenCalled()
  expect(secrets.getWithin).not.toHaveBeenCalled()
})

test('blocks unapproved relays and refuses to send tenant credentials over SMTP', async () => {
  const disallowed = fixture({ smtp: { relay: 'smtp://platform.example.test:2525', from: 'team@example.test' } })
  await expect(disallowed.send(disallowed.scope, message)).rejects.toMatchObject({ code: 'validation.notification_relay' })
  expect(disallowed.provider.send).not.toHaveBeenCalled()
  expect(disallowed.platform.send).not.toHaveBeenCalled()

  const plain = fixture({ smtp: { relay: 'smtp://platform.example.test', from: 'team@example.test', username: 'fixture' } })
  await expect(plain.send(plain.scope, message)).rejects.toMatchObject({ code: 'validation.notification' })
  expect(plain.secrets.getWithin).not.toHaveBeenCalled()
  expect(plain.provider.send).not.toHaveBeenCalled()
})

test('refuses to reuse a saved password after the relay or username changes', async () => {
  const relays = ['smtps://relay.example.test', 'smtps://other.example.test']
  for (const [relay, username] of [
    ['smtps://other.example.test', 'name+label@example.test'],
    ['smtps://relay.example.test', 'other@example.test'],
  ]) {
    const { send, scope, platform, provider } = fixture({ smtp: { relay, username, from: 'team@example.test' } }, relays)
    await expect(send(scope, message)).rejects.toMatchObject({ code: 'validation.notification' })
    expect(provider.send).not.toHaveBeenCalled()
    expect(platform.send).not.toHaveBeenCalled()
  }
})
