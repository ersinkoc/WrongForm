import type { StorageDriver } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { publishDocumentOutput } from './publish-output.js'

const id = (prefix: string) => prefix + '_01J00000000000000000000001'
const target = {
  tenantId: id('tnt'), workspaceId: id('ws'), submissionId: id('sub'), documentId: id('doc'), fileId: id('fl'),
  templateId: id('tpl'), templateVersion: 1, revision: '1', requestedAt: new Date('2026-12-26T12:00:00.000Z'), verifyCode: 'A'.repeat(26),
}

function fixture(emit: () => Promise<void>) {
  const files = new Map<string, Uint8Array>()
  const driver = {
    async put(key: string, body: ReadableStream<Uint8Array>) { files.set(key, new Uint8Array(await new Response(body).arrayBuffer())) },
    async head(key: string) { const file = files.get(key); return file ? { size: file.length } : null },
    async delete(key: string) { files.delete(key) },
  } as unknown as StorageDriver
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FROM core.submissions s')) return [{ formId: id('frm'), revision: '1', number: '7', slug: 'request' }]
    if (sql.includes('FROM core.documents ')) return []
    return [{ id: 'fixture', status: 'active', verify_code: target.verifyCode, bytes: 0, limits: {} }]
  })
  const bytes = new TextEncoder().encode('%PDF-1.7\nfixture\n%%EOF\n')
  const publish = () => publishDocumentOutput({ query, emit } as never, { name: 'local', driver }, target as never, bytes, new AbortController().signal)
  return { files, publish }
}

test('removes the private PDF when its record cannot be completed', async () => {
  const saved = fixture(async () => {})
  await saved.publish()
  expect([...saved.files.keys()]).toEqual([`t/${target.tenantId}/2026/12/${target.fileId}`])
  const failed = fixture(async () => { throw new Error('outbox is unavailable') })
  await expect(failed.publish()).rejects.toThrow('outbox is unavailable')
  expect(failed.files.size).toBe(0)
})
