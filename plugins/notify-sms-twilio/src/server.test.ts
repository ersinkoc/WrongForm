import type { PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { expect, test, vi } from 'vitest'
import { createTwilioSms } from './server.js'

const config = {
  accountSid: 'AC' + '1'.repeat(32), apiKeySid: 'SK' + '2'.repeat(32), apiKeySecret: 'fixture-private-key', from: '+15005550006',
}
const sid = 'SM' + '3'.repeat(32)
const message = { to: '+905551234567', template: 'form-verification-code', locale: 'tr-TR', data: { code: '042802' } }
const context = { tenantId: null, signal: new AbortController().signal }

async function fixture(run: (server: {
  readonly channel: ReturnType<typeof createTwilioSms>
  readonly requests: { authorization: string | undefined; body: URLSearchParams; contentType: string | undefined }[]
  readonly warn: ReturnType<typeof vi.fn<PluginLogger['warn']>>
  respond(status: number, body: object): void
}) => Promise<void>) {
  let response = { status: 201, body: { sid, status: 'queued' } as object }
  const requests: Parameters<typeof run>[0]['requests'] = []
  await using server = await createLocalHttpFixture(async (request, res) => {
    const body: Buffer[] = []
    for await (const chunk of request) body.push(Buffer.from(chunk))
    requests.push({ authorization: request.headers.authorization, contentType: request.headers['content-type'],
      body: new URLSearchParams(Buffer.concat(body).toString('utf8')) })
    res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(response.body))
  })
  const net: PluginNetContext = { fetch(input, init) {
    const url = new URL(input)
    expect(url.origin).toBe('https://api.twilio.com')
    expect(url.pathname).toBe(`/2010-04-01/Accounts/${config.accountSid}/Messages.json`)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    return fetch(server.origin + url.pathname, init)
  } }
  const warn = vi.fn<PluginLogger['warn']>()
  await run({ channel: createTwilioSms(net, { warn }), requests, warn, respond: (status, body) => { response = { status, body } } })
}

test('sends an OTP and prepared text through Twilio Messages', () => fixture(async ({ channel, requests, warn }) => {
  await expect(channel.send(message, config, context)).resolves.toEqual({ providerId: sid })
  await expect(channel.send({ ...message, template: 'sms-notification', data: { text: 'Your request was received.' } }, config, context))
    .resolves.toEqual({ providerId: sid })
  expect(requests.map(request => Object.fromEntries(request.body))).toEqual([
    { To: message.to, From: config.from, Body: 'WrongForm doğrulama kodunuz: 042802' },
    { To: message.to, From: config.from, Body: 'Your request was received.' },
  ])
  expect(requests[0]?.authorization).toBe('Basic ' + Buffer.from(config.apiKeySid + ':' + config.apiKeySecret).toString('base64'))
  expect(requests[0]?.contentType).toContain('application/x-www-form-urlencoded')
  expect(warn).not.toHaveBeenCalled()
}))

test('reports provider rejection and malformed success without disclosing any private content', () => fixture(async ({ channel, requests, warn, respond }) => {
  respond(400, { message: message.to + ' ' + config.apiKeySecret })
  await expect(channel.send(message, config, context)).rejects.toThrow(/^Twilio SMS could not be accepted$/u)
  respond(201, { sid, status: 'failed', message: message.data.code })
  await expect(channel.send(message, config, context)).rejects.toThrow(/^Twilio SMS could not be accepted$/u)
  expect(requests).toHaveLength(2)
  expect(warn.mock.calls).toEqual([
    [{ reason: 'provider_rejected', status: 400 }, 'Twilio SMS could not be accepted'],
    [{ reason: 'invalid_response', status: 201 }, 'Twilio SMS could not be accepted'],
  ])
}))

test('rejects invalid recipient, credential and OTP values', () => fixture(async ({ channel, requests }) => {
  expect(channel.recipientSchema.safeParse('05551234567').success).toBe(false)
  expect(channel.configSchema.safeParse({ ...config, apiKeySid: 'unauthorized' }).success).toBe(false)
  await expect(channel.send({ ...message, data: { code: 'not-a-code' } }, config, context)).rejects.toThrow('Invalid SMS request')
  expect(requests).toHaveLength(0)
}))
