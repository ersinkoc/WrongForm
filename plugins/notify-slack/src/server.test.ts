import type { PluginLogger, PluginNetContext } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { expect, test, vi } from 'vitest'
import { createSlackChannel } from './server.js'

const config = { webhookUrl: 'https://hooks.slack.com/services/TTEST/BTEST/fixture_token' }
const context = { tenantId: 'tnt_' + '0'.repeat(26), signal: new AbortController().signal }
const submissionId = 'sub_' + '0'.repeat(26)
const taskId = 'wft_' + '1'.repeat(26)
const runId = 'wfr_' + '2'.repeat(26)
const message = { to: 'channel' as const, locale: 'en', template: 'submission-created', data: { submissionId, number: 8 } }

async function fixture(run: (server: {
  readonly channel: ReturnType<typeof createSlackChannel>
  readonly messages: unknown[]
  readonly warn: ReturnType<typeof vi.fn<PluginLogger['warn']>>
  respond(status: number, body: string): void
}) => Promise<void>) {
  let response = { status: 200, body: 'ok' }
  const messages: unknown[] = []
  await using server = await createLocalHttpFixture(async (request, res) => {
    const body: Buffer[] = []
    for await (const chunk of request) body.push(Buffer.from(chunk))
    messages.push(JSON.parse(Buffer.concat(body).toString('utf8')))
    res.writeHead(response.status, { 'Content-Type': 'text/plain', ...(response.status === 302 && { Location: '/redirected' }) })
      .end(response.body)
  })
  const net: PluginNetContext = { fetch(input, init) {
    expect(input).toBe(config.webhookUrl)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
      headers: { 'Content-Type': 'application/json' } })
    return fetch(server.origin + '/receive', init)
  } }
  const warn = vi.fn<PluginLogger['warn']>()
  await run({ channel: createSlackChannel(net, { warn }), messages, warn, respond: (status, body) => { response = { status, body } } })
}

test('posts fixed Slack text for submissions, task assignments and workflow notices', () => fixture(async ({ channel, messages }) => {
  await expect(channel.send(message, config, context)).resolves.toEqual({})
  await channel.send({ ...message, template: 'task-assigned', data: { taskId, runId } }, config, context)
  await channel.send({ ...message, template: 'workflow-notice', locale: 'tr-TR', data: { submissionId, runId } }, config, context)
  expect(messages).toEqual([
    { text: `New WrongForm response #8 (${submissionId}).`, mrkdwn: false },
    { text: `New WrongForm task ${taskId} in workflow run ${runId}.`, mrkdwn: false },
    { text: `WrongForm iş akışı bildirimi. Akış ${runId}, yanıt ${submissionId}.`, mrkdwn: false },
  ])
}))

test('rejects invalid endpoints and arbitrary message data before dispatch', () => fixture(async ({ channel, messages }) => {
  for (const webhookUrl of [
    'https://hooks.slack.com.example.test/services/TTEST/BTEST/token',
    'http://hooks.slack.com/services/TTEST/BTEST/token',
    'https://user@hooks.slack.com/services/TTEST/BTEST/token',
    'https://hooks.slack.com:444/services/TTEST/BTEST/token',
    'https://hooks.slack.com/services/TTEST/BTEST/token?private=value',
    'https://hooks.slack.com/services/TTEST/BTEST/token#fragment',
    'https://hooks.slack.com/services/TTEST/BTEST/%74oken',
    'https://hooks.slack.com/services/TTEST/BTEST/token/next',
  ]) {
    expect(channel.configSchema.safeParse({ webhookUrl }).success).toBe(false)
    await expect(channel.send(message, { webhookUrl }, context)).rejects.toThrow('Invalid Slack notification')
  }
  await expect(channel.send({ ...message, data: { ...message.data, answer: 'private-test-answer' } }, config, context))
    .rejects.toThrow('Invalid Slack notification')
  await expect(channel.send({ ...message, content: { subject: 'Secret', text: 'Private', html: '<p>Private</p>' } }, config, context))
    .rejects.toThrow('Invalid Slack notification')
  expect(channel.recipientSchema.safeParse(config.webhookUrl).success).toBe(false)
  expect(messages).toEqual([])
}))

test('rejects provider errors, redirects and unexpected success bodies without logging private data', () => fixture(async ({ channel, messages, warn, respond }) => {
  for (const status of [403, 429, 500, 302, 200]) {
    respond(status, 'rejected ' + config.webhookUrl)
    await expect(channel.send(message, config, context)).rejects.toThrow(/^Slack notification could not be accepted$/u)
  }
  expect(messages).toHaveLength(5)
  expect(warn.mock.calls).toEqual([
    [{ reason: 'provider_rejected', status: 403 }, 'Slack notification could not be accepted'],
    [{ reason: 'provider_rejected', status: 429 }, 'Slack notification could not be accepted'],
    [{ reason: 'provider_rejected', status: 500 }, 'Slack notification could not be accepted'],
    [{ reason: 'network' }, 'Slack notification could not be accepted'],
    [{ reason: 'invalid_response', status: 200 }, 'Slack notification could not be accepted'],
  ])
}))
