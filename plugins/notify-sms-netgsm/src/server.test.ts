import type { PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { expect, test, vi } from 'vitest'
import { createNetgsmSms } from './server.js'

const config = { username: 'test-user', password: 'fixture-password', sender: 'WRONGFORM', enterpriseOtp: true }
const message = { to: '+905551234567', template: 'form-verification-code', locale: 'tr-TR', data: { code: '042802' } }
const notification = { to: '+15005550006', template: 'sms-notification', locale: 'en', data: { text: 'Your request was received.' } }
const context = { tenantId: null, signal: new AbortController().signal }
const tokenPath = '/auth/v3/token'
const otpPath = '/sms/v3/send/otp'
const sendPath = '/sms/v3/send'

interface CapturedRequest {
  readonly path: string
  readonly authorization: string | undefined
  readonly enterprise: string | string[] | undefined
  readonly json: unknown
}

async function fixture(run: (server: {
  readonly channel: ReturnType<typeof createNetgsmSms>
  readonly find: (path: string) => CapturedRequest[]
  readonly warn: ReturnType<typeof vi.fn<PluginLogger['warn']>>
  respond(path: string, status: number, body: object): void
}) => Promise<void>) {
  const responses = new Map<string, { status: number; body: object }>([
    [tokenPath, { status: 200, body: { access_token: 'fixture-token', expires_in: 3600, token_type: 'Bearer' } }],
    [otpPath, { status: 202, body: { jobId: 'otp-1' } }],
    [sendPath, { status: 202, body: { jobId: 'text-1', status: 'QUEUED', accepted: 1, rejected: 0 } }],
  ])
  const requests: CapturedRequest[] = []
  await using server = await createLocalHttpFixture(async (request, res) => {
    const body: Buffer[] = []
    for await (const chunk of request) body.push(Buffer.from(chunk))
    const path = request.url ?? '/'
    requests.push({ path, authorization: request.headers.authorization, enterprise: request.headers['x-client'],
      json: JSON.parse(Buffer.concat(body).toString('utf8')) as unknown })
    const result = responses.get(path) ?? { status: 404, body: {} }
    res.writeHead(result.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(result.body))
  })
  const net: PluginNetContext = { fetch(input, init) {
    const url = new URL(input)
    expect(url.origin).toBe('https://ext-api.netgsm.com.tr')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    return fetch(server.origin + url.pathname, init)
  } }
  const warn = vi.fn<PluginLogger['warn']>()
  await run({ channel: createNetgsmSms(net, { warn }), warn, find: path => requests.filter(item => item.path === path),
    respond: (path, status, body) => { responses.set(path, { status, body }) } })
}

test('shares the token and sends OTP and prepared text to the two Netgsm v3 endpoints', () => fixture(async ({ channel, warn, find }) => {
  await expect(Promise.all([channel.send(message, config, context), channel.send(notification, config, context)]))
    .resolves.toEqual([{ providerId: 'otp-1' }, { providerId: 'text-1' }])
  expect(find(tokenPath).map(item => item.json)).toEqual([{ username: config.username, password: config.password, scope: 'sms:send' }])
  expect(find(otpPath)).toMatchObject([{ authorization: 'Bearer fixture-token', enterprise: 'enterprise',
    json: { sender: config.sender, recipient: message.to, text: 'WrongForm dogrulama kodunuz: 042802' } }])
  expect(find(sendPath)).toMatchObject([{ authorization: 'Bearer fixture-token', enterprise: undefined,
    json: { sender: config.sender, messages: [{ recipient: notification.to, text: notification.data.text }], encoding: 'UNICODE' } }])
  expect(warn).not.toHaveBeenCalled()
}))

test('rejects unusable credentials and a rejected message without logging private provider data', () => fixture(async ({ channel, warn, find, respond }) => {
  respond(tokenPath, 403, { message: config.password })
  await expect(channel.send(message, config, context)).rejects.toThrow(/^Netgsm SMS could not be accepted$/u)
  expect(find(otpPath)).toHaveLength(0)
  respond(tokenPath, 200, { access_token: 'fresh-token', expires_in: 3600, token_type: 'Bearer' })
  respond(sendPath, 202, { jobId: 'partial', status: 'QUEUED', accepted: 0, rejected: 1, rejectedItems: [{ recipient: notification.to }] })
  await expect(channel.send(notification, config, context)).rejects.toThrow(/^Netgsm SMS could not be accepted$/u)
  expect(warn.mock.calls).toEqual([
    [{ phase: 'token', reason: 'provider_rejected', status: 403 }, 'Netgsm SMS could not be accepted'],
    [{ phase: 'send', reason: 'invalid_response', status: 202 }, 'Netgsm SMS could not be accepted'],
  ])
}))

test('rejects foreign OTP numbers before requesting a token and refreshes a rejected token on the next send', () => fixture(async ({ channel, find, respond }) => {
  await expect(channel.send({ ...message, to: notification.to }, config, context)).rejects.toThrow('Invalid SMS request')
  expect(find(tokenPath)).toHaveLength(0)
  respond(otpPath, 401, { message: 'Expired token' })
  await expect(channel.send(message, config, context)).rejects.toThrow(/^Netgsm SMS could not be accepted$/u)
  expect(find(otpPath)).toHaveLength(1)
  respond(tokenPath, 200, { access_token: 'updated-token', expires_in: 3600, token_type: 'Bearer' })
  respond(otpPath, 202, { jobId: 'otp-2' })
  await expect(channel.send(message, config, context)).resolves.toEqual({ providerId: 'otp-2' })
  expect(find(tokenPath)).toHaveLength(2)
  expect(find(otpPath)[1]?.authorization).toBe('Bearer updated-token')
}))

test('keeps one token for each account when organizations take turns', () => fixture(async ({ channel, find }) => {
  const other = { ...config, username: 'second-user' }
  for (const account of [config, other, config, other]) await channel.send(notification, account, context)
  expect(find(tokenPath).map(item => item.json)).toMatchObject([{ username: config.username }, { username: other.username }])
}))

test('stops waiting for a token when the job is cancelled', async () => {
  const fetch = vi.fn<PluginNetContext['fetch']>(() => new Promise(() => {}))
  const channel = createNetgsmSms({ fetch }, { warn() {} })
  const controller = new AbortController()
  const sending = channel.send(notification, config, { tenantId: null, signal: controller.signal })
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
  controller.abort(new Error('worker is stopping'))
  await expect(sending).rejects.toThrow('worker is stopping')
})
