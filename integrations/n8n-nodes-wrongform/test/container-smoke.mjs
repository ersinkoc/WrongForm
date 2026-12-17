import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const credentialId = 'wrongform-fixture'
const workflowId = 'wrongform-smoke'
const formId = 'frm_' + '0'.repeat(26)
const submissionId = 'sub_01'
const jobId = 'doc_' + '1'.repeat(26)
const revisionTag = '"' + 'a'.repeat(64) + '"'
const apiKey = 'wf_live_fixture'
const home = process.env.HOME
const triggerId = 'wrongform-trigger'
const endpointId = 'whk_' + '0'.repeat(26)
const signingSecret = 'a'.repeat(43)
const n8nWebhookId = '96ec8a53-25d3-4f4f-9f88-85733f27f153'
const externalUrl = 'https://workflows.example.test/'
const n8nPath = '/webhook/' + n8nWebhookId + '/wrongform'
const triggerSubmissionId = 'sub_03'
const credentialReference = { wrongFormApi: { id: credentialId, name: 'WrongForm fixture' } }
const starter = { id: 'start', name: 'Start', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} }
const actions = [
  ['List Responses', { operation: 'listSubmissions', formId, query: { limit: 1 } }],
  ['Get Response', { operation: 'getSubmission', submissionId: '={{$json.items[0].id}}' }],
  ['Update Metadata', { operation: 'updateSubmission', submissionId: '={{$json.id}}', revisionTag: '={{$json.revisionTag}}', metadata: '{"status":"approved"}' }],
  ['Generate PDF', { operation: 'generateDocument', submissionId: '={{$json.id}}', documentOptions: { idempotencyKey: 'n8n-smoke' } }],
  ['Get PDF Job', { operation: 'getDocumentJob', jobId: '={{$json.id}}' }],
  ['Reject Redirect', { operation: 'getSubmission', submissionId: 'sub_02' }],
]
const nodes = [starter, ...actions.map(([name, parameters], index) => ({
  id: 'action-' + index, name, parameters, position: [(index + 1) * 220, 0],
  type: 'n8n-nodes-wrongform.wrongForm', typeVersion: 1,
  ...(name === 'Reject Redirect' && { onError: 'continueRegularOutput' }),
  credentials: credentialReference,
}))]
const connections = Object.fromEntries(nodes.slice(0, -1).map((node, index) => [
  node.name, { main: [[{ node: nodes[index + 1].name, type: 'main', index: 0 }]] },
]))
const triggerNodes = [
  {
    id: 'trigger', name: 'WrongForm Trigger', type: 'n8n-nodes-wrongform.wrongFormTrigger',
    typeVersion: 1, position: [0, 0], parameters: {}, webhookId: n8nWebhookId,
    credentials: { ...credentialReference, wrongFormWebhook: { id: 'fixture-webhook', name: 'Fixture Webhook' } },
  },
  {
    ...nodes[2], id: 'signed-event-response', name: 'Read Event Response',
    parameters: { operation: 'getSubmission', submissionId: '={{$json.subject.id}}' },
  },
]
const apiCalls = []
const failures = []
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.headers.authorization, 'Bearer ' + apiKey)
    const call = request.method + ' ' + request.url
    apiCalls.push(call)
    const submission = '/api/v1/submissions/' + submissionId
    let body
    switch (call) {
      case 'GET /api/v1/forms/' + formId + '/submissions?limit=1':
        body = { items: [{ id: submissionId }], nextCursor: 'another-page' }
        break
      case 'GET /api/v1/webhooks/' + endpointId:
        body = { id: endpointId, url: new URL(n8nPath, externalUrl).href, status: 'active' }
        break
      case 'GET /api/v1/submissions/' + triggerSubmissionId:
        body = { id: triggerSubmissionId }
        break
      case 'GET ' + submission:
        response.setHeader('ETag', revisionTag)
        body = { id: submissionId }
        break
      case 'PATCH ' + submission:
        assert.equal(request.headers['if-match'], revisionTag)
        assert.deepEqual(await requestBody(request), { status: 'approved' })
        body = { id: submissionId, status: 'approved' }
        break
      case 'POST ' + submission + '/documents':
        assert.equal(request.headers['idempotency-key'], 'n8n-smoke')
        assert.deepEqual(await requestBody(request), {})
        response.statusCode = 202
        body = { id: jobId, status: 'queued' }
        break
      case 'GET /api/v1/document-jobs/' + jobId:
        body = { id: jobId, status: 'ready' }
        break
      case 'GET /api/v1/submissions/sub_02':
        response.writeHead(302, { Location: '/must-not-follow' }).end()
        return
      default:
        assert.fail('Unexpected API request ' + call)
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(body))
  } catch (error) {
    failures.push(error)
    response.statusCode = 500
    response.end()
  }
})

async function requestBody(request) {
  const fragments = []
  for await (const fragment of request) fragments.push(fragment)
  return JSON.parse(Buffer.concat(fragments).toString())
}

async function checkTrigger() {
  const localUrl = 'http://127.0.0.1:5678'
  const child = spawn('n8n', ['start'], {
    env: { ...process.env, WEBHOOK_URL: externalUrl, N8N_LISTEN_ADDRESS: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const exit = once(child, 'close')
  try {
    await until(async () => {
      if (child.exitCode !== null) throw new Error('n8n exited while opening the trigger')
      const ready = await fetch(localUrl + '/healthz/readiness').catch(() => undefined)
      return ready?.ok && apiCalls.includes('GET /api/v1/webhooks/' + endpointId)
    })
    const body = JSON.stringify({
      id: 'evt_' + '2'.repeat(26), type: 'submission.created', version: 1, subject: { type: 'submission', id: triggerSubmissionId },
      data: { number: 7, text: 'İstanbul' },
    }, null, 2)
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const signature = 'v1=' + createHmac('sha256', signingSecret).update(timestamp + '.' + body).digest('hex')
    const send = (payload) => fetch(localUrl + n8nPath, {
      method: 'POST', body: payload, headers: {
        'Content-Type': 'application/json', 'WF-Webhook-Id': endpointId, 'WF-Timestamp': timestamp, 'WF-Signature': signature,
      }, signal: AbortSignal.timeout(3000),
    })
    const rejected = await send(body + '\n')
    assert.equal(rejected.status, 401, await rejected.text())
    const accepted = await send(body)
    assert.equal(accepted.ok, true, await accepted.text())
    await until(() => apiCalls.includes('GET /api/v1/submissions/' + triggerSubmissionId))
    assert.equal(apiCalls.filter(call => call === 'GET /api/v1/submissions/' + triggerSubmissionId).length, 1)
    assert.deepEqual(failures, [])
  } catch (error) {
    console.error(output)
    throw error
  } finally {
    child.kill('SIGTERM')
    await exit
  }
}

async function until(check) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return
    await delay(250)
  }
  assert.fail('Timed out waiting for the n8n trigger')
}

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  const packages = join(home, '.n8n', 'nodes')
  await mkdir(packages, { recursive: true })
  await run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '/fixture/node.tgz'], { cwd: packages })
  await writeFile('/tmp/wf-credentials.json', JSON.stringify([{
    id: credentialId, name: 'WrongForm fixture', type: 'wrongFormApi', data: { baseUrl, apiKey },
  }, {
    id: 'fixture-webhook', name: 'Fixture Webhook', type: 'wrongFormWebhook', data: { webhookId: endpointId, signingSecret },
  }]))
  await writeFile('/tmp/wf-workflow.json', JSON.stringify({
    id: workflowId, name: 'WrongForm smoke', active: false, settings: { executionOrder: 'v1' }, nodes, connections,
  }))
  await run('n8n', ['import:credentials', '--input=/tmp/wf-credentials.json'])
  await run('n8n', ['import:workflow', '--input=/tmp/wf-workflow.json'])
  const { stdout } = await run('n8n', ['execute', '--id=' + workflowId, '--rawOutput'], { maxBuffer: 1024 * 1024 })
  assert.match(stdout, /"status"\s*:\s*"ready"/u)
  assert.match(stdout, /WrongForm request failed \(HTTP 302\)/u)
  assert.deepEqual(failures, [])
  assert.equal(apiCalls.length, 6)
  console.info('n8n loaded the packed WrongForm actions, ran all five REST operations, and blocked a redirect')
  await writeFile('/tmp/wf-trigger.json', JSON.stringify({
    id: triggerId, name: 'WrongForm signed trigger smoke', active: false, settings: { executionOrder: 'v1' },
    nodes: triggerNodes, connections: { 'WrongForm Trigger': { main: [[{ node: 'Read Event Response', type: 'main', index: 0 }]] } },
  }))
  await run('n8n', ['import:workflow', '--input=/tmp/wf-trigger.json'])
  await run('n8n', ['publish:workflow', '--id=' + triggerId])
  await checkTrigger()
  console.info('n8n verified the webhook registration, rejected modified bytes, and ran the signed event workflow')
} catch (error) {
  for (const failure of failures) console.error(failure)
  throw error
} finally {
  server.close()
}
