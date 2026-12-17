import type { IHookFunctions, IHttpRequestOptions, IWebhookFunctions } from 'n8n-workflow'
import { describe, expect, it, vi } from 'vitest'
import { WrongFormTrigger } from './WrongFormTrigger.node.js'

const trigger = new WrongFormTrigger()
const endpointId = 'whk_' + '0'.repeat(26)
const secret = 'a'.repeat(43)
const url = 'https://workflows.example.test/webhook/wrongform'
const webhook = { webhookId: endpointId, signingSecret: secret }
const api = { baseUrl: 'https://forms.example.test', apiKey: 'wf_live_fixture' }
const event = {
  id: 'evt_' + '0'.repeat(26), type: 'submission.created', version: 1,
  data: { number: 7, text: 'İstanbul' }, subject: { type: 'submission', id: 'sub_01' },
}
const encoder = new TextEncoder()
const original = new TextEncoder().encode(JSON.stringify(event, null, 2))

function hookFixture(registered: unknown) {
  const request = vi.fn<(options: IHttpRequestOptions) => Promise<unknown>>()
    .mockResolvedValue({ statusCode: 200, body: registered })
  const hook = {
    getCredentials: (name: string) => Promise.resolve(name === 'wrongFormApi' ? api : webhook),
    getNodeWebhookUrl: () => url, helpers: { httpRequest: request },
  }
  return { request, check: () => trigger.webhookMethods.default.checkExists.call(hook as unknown as IHookFunctions) }
}

async function signature(body: Uint8Array, timestamp: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const prefix = encoder.encode(timestamp + '.')
  const message = new Uint8Array(prefix.byteLength + body.byteLength)
  message.set(prefix)
  message.set(body, prefix.byteLength)
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
  return 'v1=' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function eventFixture({ body = original, signedBody = original, age = 0, id = endpointId } = {}) {
  const timestamp = Math.floor(Date.now() / 1000 - age).toString()
  const headers = {
    'wf-webhook-id': id, 'wf-timestamp': timestamp, 'wf-signature': await signature(signedBody, timestamp),
    'wf-event': 'not.the.signed.event',
  }
  const end = vi.fn()
  const status = vi.fn(() => ({ end }))
  const request = { contentType: 'application/json', readRawBody: vi.fn(async () => { request.rawBody = body }), rawBody: undefined as Uint8Array | undefined }
  const context = {
    getCredentials: async () => webhook, getHeaderData: () => headers,
    getResponseObject: () => ({ status }), getRequestObject: () => request,
  }
  return { run: () => trigger.webhook.call(context as unknown as IWebhookFunctions), status, end, request }
}

describe('WrongForm n8n trigger', () => {
  it('binds only a registered endpoint for the exact workflow URL', async () => {
    const { request, check } = hookFixture({ id: endpointId, url, status: 'paused' })
    await expect(check()).resolves.toBe(true)
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET', url: api.baseUrl + '/api/v1/webhooks/' + endpointId, disableFollowRedirect: true,
      headers: expect.objectContaining({ Authorization: 'Bearer ' + api.apiKey }),
    }))
    for (const registration of [
      { id: endpointId, url: url + '-other', status: 'active' },
      { id: endpointId, url, status: 'archived' },
      { id: 'whk_other', url, status: 'active' },
    ]) {
      await expect(hookFixture(registration).check()).rejects.toThrow('Register this trigger')
    }
  })

  it('reads the original UTF-8 bytes and emits the signed event, excluding request headers', async () => {
    const { run, status, request } = await eventFixture()
    await expect(run()).resolves.toEqual({ workflowData: [[{ json: event }]] })
    expect(request.readRawBody).toHaveBeenCalledOnce()
    expect(status).not.toHaveBeenCalled()
  })

  it('rejects altered bytes, wrong endpoint IDs and expired signatures without emitting an item', async () => {
    for (const change of [{ body: encoder.encode(JSON.stringify(event)) }, { age: 360 }, { id: 'whk_other' }]) {
      const fixture = await eventFixture(change)
      await expect(fixture.run()).resolves.toEqual({ noWebhookResponse: true })
      expect(fixture.status).toHaveBeenCalledWith(401)
      expect(fixture.end).toHaveBeenCalledOnce()
    }
  })

  it('rejects an authenticated body that is not an event object', async () => {
    const body = encoder.encode('[]')
    const fixture = await eventFixture({ body, signedBody: body })
    await expect(fixture.run()).resolves.toEqual({ noWebhookResponse: true })
    expect(fixture.status).toHaveBeenCalledWith(400)
  })
})
