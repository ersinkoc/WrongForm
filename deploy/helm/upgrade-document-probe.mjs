import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'

const pngSignature = '89504e470d0a1a0a'

export async function verifyUpgradeDocuments({ origin, session, formPath, draftRev, submissionId }) {
  const previewPath = formPath + '/draft/print-preview'
  const renderPath = '/api/v1/submissions/' + submissionId + '/documents'
  const previewInput = { rev: draftRev, sampleValues: { upgrade_answer: 'Preview after the Helm upgrade' } }
  function request(path, { headers = {}, body, signal = AbortSignal.timeout(45_000) } = {}) {
    return fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal,
    })
  }

  const [anonymousPreview, anonymousQueue] = await Promise.all([
    request(previewPath, { body: previewInput }),
    request(renderPath, { body: {} }),
  ])
  await Promise.all([anonymousPreview.body?.cancel(), anonymousQueue.body?.cancel()])
  assert.deepEqual({ preview: anonymousPreview.status, queue: anonymousQueue.status }, { preview: 401, queue: 401 },
    'Anonymous document requests must be denied')

  const observed = {}
  const deadline = AbortSignal.timeout(90_000)
  async function checkPreview() {
    const preview = await request(previewPath, { headers: session, body: previewInput })
    observed.previewStatus = preview.status
    assert.equal(preview.status, 200)
    assert.ok(['no-store', 'private, no-store'].includes(preview.headers.get('cache-control')))
    const { rev, pages } = await preview.json()
    assert.equal(rev, draftRev)
    assert.ok(Array.isArray(pages) && pages.length > 0)
    for (const { png } of pages) assert.equal(Buffer.from(png, 'base64').subarray(0, 8).toString('hex'), pngSignature)
  }

  async function checkQueuedPdf() {
    const queued = await request(renderPath, { headers: { ...session, 'Idempotency-Key': 'helm-upgrade-document' }, body: {} })
    observed.queueStatus = queued.status
    assert.equal(queued.status, 202)
    const { id } = await queued.json()
    assert.match(id, /^doc_[0-9A-HJKMNP-TV-Z]{26}$/u)
    const jobPath = '/api/v1/document-jobs/' + id
    assert.equal(queued.headers.get('location'), jobPath)
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(60_000)])
    for (;;) {
      const response = await request(jobPath, { headers: session, signal })
      observed.jobHttpStatus = response.status
      assert.equal(response.status, 200)
      const { status } = await response.json()
      observed.jobStatus = ['queued', 'ready', 'failed'].includes(status) ? status : 'unexpected'
      if (status === 'ready') break
      assert.equal(status, 'queued', 'The worker did not produce the document')
      await setTimeout(250, undefined, { signal })
    }
    const download = await request('/api/v1/documents/' + id + '/content', { headers: session, signal: deadline })
    observed.downloadStatus = download.status
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('content-type'), 'application/pdf')
    assert.equal(download.headers.get('cache-control'), 'private, no-store')
    assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  }

  const [preview, queued] = await Promise.allSettled([checkPreview(), checkQueuedPdf()])
  const results = { anonymousDenied: true, draftPreview: preview.status === 'fulfilled', queuedPdf: queued.status === 'fulfilled' }
  if (!results.draftPreview || !results.queuedPdf) {
    throw new Error('The split deployment document checks failed', { cause: { ...results, ...observed } })
  }
  return results
}
