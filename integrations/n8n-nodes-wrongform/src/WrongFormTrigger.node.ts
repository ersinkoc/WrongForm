import type { IHookFunctions, INodeType, INodeTypeDescription, IWebhookFunctions, IWebhookResponseData } from 'n8n-workflow'
import { verifyWebhook } from '@wrongform/sdk/webhooks'
import { connection, object, request, requestOptions, wrongFormCredential } from './api.js'

const credential = 'wrongFormWebhook'
const maximumBodyBytes = 1_048_576

async function registration(context: Pick<IHookFunctions | IWebhookFunctions, 'getCredentials'>) {
  const { webhookId, signingSecret } = await context.getCredentials(credential)
  if (typeof webhookId !== 'string' || !/^whk_[0-9A-HJKMNP-TV-Z]{26}$/u.test(webhookId) ||
      typeof signingSecret !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(signingSecret)) {
    throw new Error('Enter the Webhook ID and signing secret issued by WrongForm')
  }
  return { webhookId, signingSecret }
}

async function verifyRegistration(this: IHookFunctions): Promise<boolean> {
  const url = this.getNodeWebhookUrl('default')
  if (!url || URL.parse(url)?.protocol !== 'https:') throw new Error('Configure an HTTPS webhook URL in n8n')
  const { origin, apiKey } = await connection(this)
  const { webhookId } = await registration(this)
  const endpoint = await request(this, {
    ...requestOptions(apiKey), method: 'GET', url: origin + '/api/v1/webhooks/' + webhookId,
  })
  if (endpoint.id !== webhookId || endpoint.url !== url ||
      (endpoint.status !== 'paused' && endpoint.status !== 'active' && endpoint.status !== 'disabled')) {
    throw new Error('Register this trigger’s HTTPS webhook URL in WrongForm and select its credential')
  }
  return true
}

function reject(context: IWebhookFunctions, status: number): IWebhookResponseData {
  context.getResponseObject().status(status).end()
  return { noWebhookResponse: true }
}

export class WrongFormTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'WrongForm Trigger', name: 'wrongFormTrigger', group: ['trigger'], version: 1,
    description: 'Start a workflow when WrongForm sends a signed event', defaults: { name: 'WrongForm Trigger' },
    inputs: [], outputs: ['main'],
    credentials: [{ name: wrongFormCredential, required: true }, { name: credential, required: true }],
    webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', responseData: 'noData', path: 'wrongform' }],
    properties: [],
  }

  webhookMethods = {
    default: {
      checkExists: verifyRegistration,
      create: verifyRegistration,
      async delete() { return true },
    },
  }

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const { webhookId, signingSecret } = await registration(this)
    const headers = this.getHeaderData()
    const signature = headers['wf-signature']
    const timestamp = headers['wf-timestamp']
    if (headers['wf-webhook-id'] !== webhookId || typeof signature !== 'string' || typeof timestamp !== 'string') return reject(this, 401)

    const received = this.getRequestObject()
    if (received.contentType !== 'application/json') return reject(this, 415)
    if (!received.rawBody) await received.readRawBody()
    const bytes = received.rawBody
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return reject(this, 400)
    if (bytes.byteLength > maximumBodyBytes) return reject(this, 413)
    if (!await verifyWebhook(bytes, { 'WF-Signature': signature, 'WF-Timestamp': timestamp }, signingSecret)) return reject(this, 401)

    let event: unknown
    try {
      event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      return reject(this, 400)
    }
    if (!object(event) || typeof event.id !== 'string' || typeof event.type !== 'string' || event.version !== 1) return reject(this, 400)
    return { workflowData: [[{ json: event }]] }
  }
}
