import { createHash } from 'node:crypto'
import type { SqlExecutor, StorageDriver } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { prepareSubmissionDocumentPages, readSubmissionDocumentSource } from './source.js'

const scope = { tenantId: 'tenant', workspaceId: 'workspace', formId: 'form', submissionId: 'submission', versionId: 'version', revision: '4' }
const pdf = Buffer.from('%PDF-fixture')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=', 'base64')
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const fileId = 'fil_' + '1'.repeat(26)
function source(mime: 'application/pdf' | 'image/png', data: Buffer) {
  return { fileId, adapter: 'local', storageKey: 'private/source', status: 'clean' as const, size: data.length,
    sha256: digest(data), mime, name: mime === 'application/pdf' ? 'archive.pdf' : 'scan.png' }
}

function storage(data: Buffer) {
  const driver: StorageDriver & Required<Pick<StorageDriver, 'append'>> = {
    head: vi.fn(async () => ({ size: data.length })),
    get: vi.fn(async () => new Response(new Uint8Array(data)).body ?? expect.unreachable()),
    async put() {},
    async append() {},
    async delete() {},
  }
  return { name: 'local', driver }
}

test('loads the checked attachment reference from the authorized response revision only', async () => {
  const file = source('application/pdf', pdf)
  const ref = { fileId, mime: file.mime, name: file.name, size: file.size }
  const query = vi.fn<SqlExecutor['query']>(async () => [{ ...file, fieldValue: [ref] }])
  await expect(readSubmissionDocumentSource({ query }, scope, 'invoice', fileId)).resolves.toEqual(file)
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('s.anonymized_at IS NULL'),
    [scope.tenantId, scope.workspaceId, scope.formId, scope.submissionId, scope.versionId, scope.revision, 'invoice', fileId])
  for (const result of [[], [{ ...file, fieldValue: [] }], [{ ...file, status: 'quarantined', fieldValue: ref }],
    [{ ...file, fieldValue: [{ ...ref, size: 2 }] }], [{ ...file, fieldValue: [{ ...ref, fileId: 'fil_' + '2'.repeat(26) }] }]]) {
    query.mockResolvedValueOnce(result)
    await expect(readSubmissionDocumentSource({ query }, scope, 'invoice', fileId)).rejects.toMatchObject({ code: 'documents.not_found' })
  }
})

test('prepares verified PDF or a still image and rejects bytes with a mismatched digest', async () => {
  const raster = vi.fn(async () => [{ page: 1, png, widthPt: 20, heightPt: 20 }])
  const signal = new AbortController().signal
  const file = source('application/pdf', pdf)
  await expect(prepareSubmissionDocumentPages(storage(pdf), file, raster, signal))
    .resolves.toEqual([{ type: 'image', mime: 'image/png', data: png }])
  expect(raster).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), { dpi: 150, maxSourcePages: 20, maxDimension: 2000 }, {}, signal)
  await expect(prepareSubmissionDocumentPages(storage(png), source('image/png', png), undefined, signal))
    .resolves.toEqual([{ type: 'image', mime: 'image/png', data: new Uint8Array(png) }])
  await expect(prepareSubmissionDocumentPages(storage(pdf), { ...file, sha256: digest(png) }, raster, signal))
    .rejects.toMatchObject({ code: 'documents.not_found' })
  expect(raster).toHaveBeenCalledOnce()
})
