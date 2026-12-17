import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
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
  credentials: { wrongFormApi: { id: credentialId, name: 'WrongForm fixture' } },
}))]
const connections = Object.fromEntries(nodes.slice(0, -1).map((node, index) => [
  node.name, { main: [[{ node: nodes[index + 1].name, type: 'main', index: 0 }]] },
]))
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

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  const packages = join(home, '.n8n', 'nodes')
  await mkdir(packages, { recursive: true })
  await run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '/fixture/node.tgz'], { cwd: packages })
  await writeFile('/tmp/wf-credentials.json', JSON.stringify([{
    id: credentialId, name: 'WrongForm fixture', type: 'wrongFormApi', data: { baseUrl, apiKey },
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
} catch (error) {
  for (const failure of failures) console.error(failure)
  throw error
} finally {
  server.close()
}
