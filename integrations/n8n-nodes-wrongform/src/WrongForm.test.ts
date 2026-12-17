import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow'
import { describe, expect, it, vi } from 'vitest'
import { WrongForm } from './WrongForm.node.js'

const origin = 'https://forms.example.test'
const tag = '"' + 'a'.repeat(64) + '"'
const formId = 'frm_' + '0'.repeat(26)
const revision = { statusCode: 200, headers: { etag: tag }, body: { id: 'sub_01' } }

function fixture(parameters: Record<string, unknown>, response: unknown = revision, baseUrl = origin, count = 1, continueOnFail = false) {
  const request = vi.fn<(options: IHttpRequestOptions) => Promise<unknown>>().mockResolvedValue(response)
  const context = {
    getInputData: () => Array.from({ length: count }, () => ({ json: {} })),
    getCredentials: () => Promise.resolve({ baseUrl, apiKey: 'wf_live_fixture' }),
    getNodeParameter: (key: string, _index: number, fallback: unknown) => parameters[key] ?? fallback,
    helpers: { httpRequest: request },
    continueOnFail: () => continueOnFail,
  }
  return { request, run: () => new WrongForm().execute.call(context as unknown as IExecuteFunctions) }
}

describe('WrongForm n8n action', () => {
  it('passes filter and cursor to REST and pairs one page with each input', async () => {
    const body = { items: [{ id: 'sub_01' }], nextCursor: 'page-two' }
    const { request, run } = fixture({ operation: 'listSubmissions', formId, query: { filter: '{"op":"and","items":[]}', cursor: 'page-one', limit: 25 } },
      { statusCode: 200, headers: {}, body }, origin, 2)
    expect(await run()).toEqual([[{ json: body, pairedItem: { item: 0 } }, { json: body, pairedItem: { item: 1 } }]])
    expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
      method: 'GET', url: origin + '/api/v1/forms/' + formId + '/submissions',
      qs: { filter: '{"op":"and","items":[]}', cursor: 'page-one', limit: 25 },
      headers: { Authorization: 'Bearer wf_live_fixture', Accept: 'application/json' },
      disableFollowRedirect: true,
    }))
  })

  it('surfaces the revision tag from the REST header', async () => {
    const { run } = fixture({ operation: 'getSubmission', submissionId: 'sub_01' })
    expect(await run()).toEqual([[{ json: { id: 'sub_01', revisionTag: tag }, pairedItem: { item: 0 } }]])
  })

  it('sends metadata and the revision tag with the patch', async () => {
    const { request, run } = fixture({ operation: 'updateSubmission', submissionId: 'sub_01', revisionTag: tag,
      metadata: '{"status":"approved","tags":[],"assigneeId":null}' })
    await run()
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'PATCH', url: origin + '/api/v1/submissions/sub_01',
      body: { status: 'approved', tags: [], assigneeId: null },
      headers: expect.objectContaining({ 'If-Match': tag }),
    }))
  })

  it('queues a PDF with the supplied idempotency key and reads the job separately', async () => {
    const body = { id: 'doc_00000000000000000000000001', status: 'queued' }
    const generate = fixture({ operation: 'generateDocument', submissionId: 'sub_01', documentOptions: { idempotencyKey: 'run-42' } },
      { statusCode: 202, headers: {}, body })
    expect(await generate.run()).toEqual([[{ json: body, pairedItem: { item: 0 } }]])
    expect(generate.request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST', url: origin + '/api/v1/submissions/sub_01/documents', body: '{}',
      headers: expect.objectContaining({ 'Idempotency-Key': 'run-42', 'Content-Type': 'application/json' }),
    }))
    const job = fixture({ operation: 'getDocumentJob', jobId: 'doc_00000000000000000000000001' }, { statusCode: 200, headers: {}, body })
    await job.run()
    expect(job.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', url: origin + '/api/v1/document-jobs/doc_00000000000000000000000001' }))
  })

  it('rejects invalid credential origins, path segments and request payloads before sending', async () => {
    for (const url of ['http://forms.example.test', 'https://user@forms.example.test', origin + '/other']) {
      const { request, run } = fixture({ operation: 'getSubmission', submissionId: 'sub_01' }, revision, url)
      await expect(run()).rejects.toThrow('installation origin')
      expect(request).not.toHaveBeenCalled()
    }
    const invalid = fixture({ operation: 'getSubmission', submissionId: '../other' })
    await expect(invalid.run()).rejects.toThrow('Response ID')
    expect(invalid.request).not.toHaveBeenCalled()
    const invalidPatch = fixture({ operation: 'updateSubmission', submissionId: 'sub_01', revisionTag: tag, metadata: '{"values":{}}' })
    await expect(invalidPatch.run()).rejects.toThrow('Response Metadata')
    expect(invalidPatch.request).not.toHaveBeenCalled()
  })

  it('keeps transport failures and HTTP error bodies out of the workflow output', async () => {
    const parameters = { operation: 'getSubmission', submissionId: 'sub_01' }
    const redirect = fixture(parameters, { statusCode: 302, headers: { location: 'https://other.invalid' }, body: { secret: 'private' } },
      origin, 1, true)
    expect(await redirect.run()).toEqual([[{ json: { error: 'WrongForm request failed (HTTP 302)' }, pairedItem: { item: 0 } }]])
    expect(redirect.request).toHaveBeenCalledTimes(1)
    const network = fixture(parameters)
    network.request.mockRejectedValue(new Error('Bearer wf_live_fixture'))
    await expect(network.run()).rejects.toThrow(/^Could not connect to WrongForm$/u)
  })
})
