import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'

const { mcpServers: { wrongform: { url, headers } } } = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(process.cwd(), 'package.json'))
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const client = new Client({ name: 'wrongform-release-acceptance', version: '1.0.0' })

try {
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
  async function tool(name, args) {
    const result = await client.callTool({ name, arguments: args })
    assert.equal(result.isError ?? false, false, name)
    assert.ok(result.structuredContent, name)
    return result.structuredContent
  }

  const { items: workspaces } = await tool('list_form_workspaces', {})
  const draft = await tool('create_form', {
    title: 'MCP acceptance intake',
    workspaceId: workspaces[0].id,
    idempotencyKey: 'acceptance-create',
    source: { kind: 'description', prompt: 'Create a form with a public note and a private note.' },
  })
  const { schema } = await tool('get_form', { formId: draft.id, includeSchema: true })
  const field = Object.values(schema.nodes).find(node => node.key === 'public_note')
  assert.ok(field)
  const operations = [{ kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: 'Reviewed public note' }]
  const preview = await tool('propose_form_changes', { formId: draft.id, expectedDraftRev: draft.draftRev, operations })
  const applied = await tool('apply_form_changes', { formId: draft.id, operations,
    confirmation: preview.confirmation, idempotencyKey: 'acceptance-apply' })
  const published = await tool('publish_form', { formId: draft.id, expectedDraftRev: applied.draftRev, idempotencyKey: 'acceptance-publish' })
  const { items } = await tool('query_submissions', { formId: draft.id, query: { columns: ['values.public_note'], filter: { field: 'number', op: 'between', value: [1, 1] } } })
  assert.equal(items.length, 1)
  assert.equal(items[0].cells['values.public_note'], 'Visible acceptance answer')
  const response = await tool('get_submission', { submissionId: items[0].id })
  assert.deepEqual(response.values, { public_note: 'Visible acceptance answer' })
  const uri = 'wrongform://forms/' + draft.id + '/versions/' + published.version
  const resource = await client.readResource({ uri })
  assert.ok(resource.contents[0]?.text.includes('Reviewed public note'))
} finally {
  await client.close()
}
