import { expect, test } from 'vitest'
import { describeMcpCall } from './audit.js'

const formId = 'frm_' + '0'.repeat(26)
const submissionId = 'sub_' + '1'.repeat(26)
const call = (name: unknown, input?: unknown) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } })

test('names the tool and the record it addresses', () => {
  expect(describeMcpCall(call('get_form', { formId }))).toEqual({
    data: { via: 'mcp', method: 'tools/call', tool: 'get_form' }, subject: { type: 'form', id: formId },
  })
  expect(describeMcpCall(call('update_submission', { submissionId, text: 'Ada Lovelace' }))).toEqual({
    data: { via: 'mcp', method: 'tools/call', tool: 'update_submission' }, subject: { type: 'submission', id: submissionId },
  })
  expect(describeMcpCall({ method: 'resources/read', params: { uri: `wrongform://forms/${formId}/versions/2` } })).toEqual({
    data: { via: 'mcp', method: 'resources/read' }, subject: { type: 'form', id: formId },
  })
  expect(describeMcpCall({ method: 'tools/list' })).toEqual({ data: { via: 'mcp', method: 'tools/list' } })
})

test('never copies text supplied by the client', () => {
  const secret = 'ada@example.test'
  for (const payload of [
    undefined, null, secret, [secret], { method: secret }, { method: secret, params: { name: secret } },
    call(secret, { formId }), call({ secret }), call('get_form', { formId: secret }), call('get_form', { formId: `${formId}\n${secret}` }),
    call('create_form', { title: secret, workspaceId: secret }), { method: 'resources/read', params: { uri: `wrongform://forms/${secret}/schema` } },
  ]) expect(JSON.stringify(describeMcpCall(payload))).not.toContain(secret)
  expect(describeMcpCall(call(secret, { formId }))).toEqual({ data: { via: 'mcp', method: 'tools/call', tool: 'unknown' } })
})
