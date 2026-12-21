import type { PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { expect, test, vi } from 'vitest'
import { createTeamsChannel } from './server.js'

const triggerId = '00000000-0000-0000-0000-000000000000'
const flowId = '11111111-1111-1111-1111-111111111111'
const triggerPath = `/utilities/webhooks/trigger/${triggerId}/direct/workflows/${flowId}/invoke`
const scope = '%2Futilities%2Fwebhooks%2Ftrigger%2F' + triggerId + '%2Fdirect%2Fworkflows%2F' + flowId + '%2Finvoke'
const search = 'api-version=1&sp=' + scope + '&source=teams&sig=fixture_signature'
const config = { webhookUrl: 'https://prod-158.api.powerplatform.com' + triggerPath + '?' + search }
const context = { tenantId: 'tnt_' + '0'.repeat(26), signal: new AbortController().signal }
const submissionId = 'sub_' + '0'.repeat(26)
const taskId = 'wft_' + '1'.repeat(26)
const runId = 'wfr_' + '2'.repeat(26)
const message = { to: 'channel' as const, locale: 'en', template: 'submission-created', data: { submissionId, number: 8 } }

const card = (text: string) => ({
  type: 'message',
  attachments: [{
    contentType: 'application/vnd.microsoft.card.adaptive',
    content: { type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
      body: [{ type: 'TextBlock', wrap: true, text }] },
  }],
})

async function fixture(run: (server: {
  readonly channel: ReturnType<typeof createTeamsChannel>
  readonly messages: unknown[]
  readonly warn: ReturnType<typeof vi.fn<PluginLogger['warn']>>
  respond(status: number, body: string): void
}) => Promise<void>, url: string = config.webhookUrl) {
  let response = { status: 202, body: '' }
  const messages: unknown[] = []
  await using server = await createLocalHttpFixture(async (request, res) => {
    const body: Buffer[] = []
    for await (const chunk of request) body.push(Buffer.from(chunk))
    messages.push(JSON.parse(Buffer.concat(body).toString('utf8')))
    res.writeHead(response.status, { 'Content-Type': 'application/json', ...(response.status === 302 && { Location: '/redirected' }) })
      .end(response.body)
  })
  const net: PluginNetContext = { fetch(input, init) {
    expect(input).toBe(url)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
      headers: { 'Content-Type': 'application/json' } })
    return fetch(server.origin + '/receive', init)
  } }
  const warn = vi.fn<PluginLogger['warn']>()
  await run({ channel: createTeamsChannel(net, { warn }), messages, warn, respond: (status, body) => { response = { status, body } } })
}

test('posts Adaptive Cards carrying only registration references for submissions, task assignments and workflow notices', () => fixture(async ({ channel, messages }) => {
  await expect(channel.send(message, config, context)).resolves.toEqual({})
  await channel.send({ ...message, template: 'task-assigned', data: { taskId, runId } }, config, context)
  await channel.send({ ...message, template: 'workflow-notice', locale: 'tr-TR', data: { submissionId, runId } }, config, context)
  expect(messages).toEqual([
    card(`New WrongForm response #8 (${submissionId}).`),
    card(`New WrongForm task ${taskId} in workflow run ${runId}.`),
    card(`WrongForm iş akışı bildirimi. Akış ${runId}, yanıt ${submissionId}.`),
  ])
}))

test('accepts the documented cu trigger path variant', () => {
  const cu = config.webhookUrl.replace('/direct/workflows/', '/direct/cu/7/workflows/')
  return fixture(async ({ channel }) => {
    await expect(channel.send(message, { webhookUrl: cu }, context)).resolves.toEqual({})
  }, cu)
})

test('rejects invalid endpoints and arbitrary message data before dispatch', () => fixture(async ({ channel, messages }) => {
  const base = 'https://prod-158.api.powerplatform.com'
  for (const webhookUrl of [
    'https://hooks.slack.com/services/TTEST/BTEST/fixture_token',
    'https://api.powerplatform.com' + triggerPath + '?' + search,
    'https://prod-158.api.powerplatform.com.evil.test' + triggerPath + '?' + search,
    'https://prod-158.powerplatform.com' + triggerPath + '?' + search,
    'http://prod-158.api.powerplatform.com' + triggerPath + '?' + search,
    'https://user@prod-158.api.powerplatform.com' + triggerPath + '?' + search,
    'https://prod-158.api.powerplatform.com:444' + triggerPath + '?' + search,
    base + triggerPath + '?api-version=1&sp=%2Futilities',
    base + triggerPath + '?api-version=1&sig=fixture_signature',
    base + triggerPath + '?api-version=1&sp=%2Futilities&sig=',
    config.webhookUrl + '&private=value',
    config.webhookUrl + '#fragment',
    base + '/utilities/webhooks/trigger/00000000-0000-0000-0000-0000000000%30/direct/workflows/' + flowId + '/invoke?' + search,
    base + '/utilities/webhooks/trigger/' + triggerId + '/manual/paths/invoke?' + search,
    base + '/direct/workflows/' + flowId + '/invoke?' + search,
    base + '/utilities/webhooks/trigger/' + triggerId + '/direct/workflows/not-a-guid/invoke?' + search,
  ]) {
    expect(channel.configSchema.safeParse({ webhookUrl }).success).toBe(false)
    await expect(channel.send(message, { webhookUrl }, context)).rejects.toThrow('Invalid Teams notification')
  }
  await expect(channel.send({ ...message, data: { ...message.data, answer: 'private-test-answer' } }, config, context))
    .rejects.toThrow('Invalid Teams notification')
  await expect(channel.send({ ...message, content: { subject: 'Secret', text: 'Private', html: '<p>Private</p>' } }, config, context))
    .rejects.toThrow('Invalid Teams notification')
  await expect(channel.send({ ...message, attachments: [{ fileId: 'file_1' }] }, config, context))
    .rejects.toThrow('Invalid Teams notification')
  expect(channel.recipientSchema.safeParse(config.webhookUrl).success).toBe(false)
  expect(messages).toEqual([])
}))

test('rejects provider errors, redirects and unexpected success statuses without leaking the trigger URL', () => fixture(async ({ channel, messages, warn, respond }) => {
  for (const status of [403, 429, 500, 302, 200]) {
    respond(status, 'rejected ' + config.webhookUrl)
    await expect(channel.send(message, config, context)).rejects.toThrow(/^Teams notification could not be accepted$/u)
  }
  expect(messages).toHaveLength(5)
  respond(202, 'accepted ' + config.webhookUrl)
  await expect(channel.send(message, config, context)).resolves.toEqual({})
  expect(warn.mock.calls).toEqual([
    [{ reason: 'provider_rejected', status: 403 }, 'Teams notification could not be accepted'],
    [{ reason: 'provider_rejected', status: 429 }, 'Teams notification could not be accepted'],
    [{ reason: 'provider_rejected', status: 500 }, 'Teams notification could not be accepted'],
    [{ reason: 'network' }, 'Teams notification could not be accepted'],
    [{ reason: 'invalid_response', status: 200 }, 'Teams notification could not be accepted'],
  ])
  const logged = JSON.stringify(warn.mock.calls)
  expect(logged).not.toContain('powerplatform')
  expect(logged).not.toContain('fixture_signature')
}))
