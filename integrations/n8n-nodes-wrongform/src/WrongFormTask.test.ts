import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow'
import { describe, expect, it, vi } from 'vitest'
import { WrongFormTask } from './WrongFormTask.node.js'

const baseUrl = 'https://forms.example.test'
const tenantId = 'tnt_' + '0'.repeat(26)
const taskId = 'wft_' + '1'.repeat(26)
const sessionToken = 'a'.repeat(42) + 'A'
const csrfToken = 'b'.repeat(42) + 'E'
const revisionTag = '"' + 'a'.repeat(64) + '"'

function fixture(parameters: Record<string, unknown>, statusCode = 204, fields: Record<string, string> = {}) {
  const request = vi.fn<(options: IHttpRequestOptions) => Promise<unknown>>()
    .mockResolvedValue({ statusCode, body: { private: sessionToken } })
  const context = {
    getInputData: () => [{ json: {} }],
    getCredentials: vi.fn(async () => ({ baseUrl, tenantId, sessionToken, csrfToken, ...fields })),
    getNodeParameter: (key: string, _item: number, fallback: unknown) => parameters[key] ?? fallback,
    helpers: { httpRequest: request }, continueOnFail: () => false,
  }
  return { request, context, run: () => new WrongFormTask().execute.call(context as unknown as IExecuteFunctions) }
}

describe('WrongForm n8n member task', () => {
  it('uses the organization’s live member proof and accepts the empty 204 response', async () => {
    const { run, request, context } = fixture({ taskId, decision: 'approved', options: { comment: '  Reviewed  ' } })
    expect(await run()).toEqual([[{ json: { taskId, status: 'completed' }, pairedItem: { item: 0 } }]])
    expect(context.getCredentials).toHaveBeenCalledWith('wrongFormMemberSession')
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST', url: baseUrl + '/api/v1/tasks/' + taskId + '/complete', disableFollowRedirect: true,
      headers: {
        Accept: 'application/json', Cookie: '__Host-wf_session=' + sessionToken + '; __Host-wf_csrf=' + csrfToken,
        'X-WF-CSRF': csrfToken, 'X-WF-Tenant': tenantId,
      },
      body: { decision: 'approved', comment: 'Reviewed' },
    }))
  })

  it('binds changes to the opened response revision', async () => {
    const parameters = { taskId, decision: 'done', options: { values: '{"quantity":2}', revisionTag } }
    const { run, request } = fixture(parameters)
    await run()
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({ 'If-Match': revisionTag }),
      body: { decision: 'done', values: { quantity: 2 } },
    }))
    const missing = fixture({ ...parameters, options: { values: '{"quantity":2}' } })
    await expect(missing.run()).rejects.toThrow('Revision Tag')
    expect(missing.request).not.toHaveBeenCalled()
  })

  it('rejects invalid credentials and parameters before sending member proof', async () => {
    for (const fields of [{ baseUrl: 'http://127.0.0.1:8080' }, { sessionToken: sessionToken + ';x=x' }, { tenantId: 'other' }]) {
      const bad = fixture({ taskId, decision: 'approved' }, 204, fields)
      await expect(bad.run()).rejects.toThrow()
      expect(bad.request).not.toHaveBeenCalled()
    }
    const invalid = fixture({ taskId: '../other', decision: 'approved' })
    await expect(invalid.run()).rejects.toThrow('Task ID')
    expect(invalid.request).not.toHaveBeenCalled()
  })

  it('surfaces expired, unauthorized, closed and redirected requests without response content', async () => {
    for (const status of [301, 401, 403, 404, 409, 422]) {
      const { run, request } = fixture({ taskId, decision: 'rejected' }, status)
      await expect(run()).rejects.toThrow('WrongForm request failed (HTTP ' + status + ')')
      expect(request).toHaveBeenCalledOnce()
    }
  })
})
