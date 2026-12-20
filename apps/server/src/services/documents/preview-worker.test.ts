import { v } from '@oxog/vld'
import { RequestContextStore, SecretKeyRing } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createDocumentPreviewWorker, workerDocumentPreview } from './preview-worker.js'

const tenantId = 'tnt_00000000000000000000000001'
const pdf = Buffer.from('%PDF-1.7\nSynthetic preview\n%%EOF\n')
const png = Buffer.from('89504e470d0a1a0a', 'hex')
const print = { html: '<p>Private sample</p>', assets: {}, paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 } } as const

test('claims by opaque identifiers and restores private renderer input and output', async () => {
  const keys = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 71) }])
  let input: Uint8Array | undefined
  let output: Uint8Array | undefined
  let id = ''
  const tx: SqlExecutor = { async query(statement, parameters = []) {
    if (statement.includes('FROM core.tenants')) return [{ id: tenantId }]
    if (statement.includes('INSERT INTO core.document_preview_jobs')) {
      id = v.string().parse(parameters[1])
      input = v.custom<Uint8Array>(item => item instanceof Uint8Array).parse(parameters[2])
      expect(Buffer.from(input).includes('Private sample')).toBe(false)
      return [{ id: parameters[1] }]
    }
    if (statement.includes('SET status = \'running\'')) return [{ input, inputVersion: 1, remainingMs: 74_000 }]
    if (statement.includes('SET status = \'ready\'')) {
      output = v.custom<Uint8Array>(item => item instanceof Uint8Array).parse(parameters[2])
      expect(Buffer.from(output).includes(png.toString('base64'))).toBe(false)
    }
    if (statement.includes('SELECT status, output')) {
      await worker({ tenantId, id }, new AbortController().signal)
      return [{ status: 'ready', output, outputVersion: 1 }]
    }
    if (statement.includes('DELETE FROM core.document_preview_jobs')) input = output = undefined
    return []
  } }
  const database: Pick<DatabasePools, 'withTenant'> = { withTenant: async (_tenant, run) => run(tx) }
  const requests = new RequestContextStore()
  const render = vi.fn(async () => {
    expect(requests.require()).toMatchObject({ tenantId, actor: { kind: 'system' },
      permissions: { tenant: new Set(), workspaces: new Map() } })
    return pdf
  })
  const rasterize = vi.fn(async () => {
    expect(requests.require().tenantId).toBe(tenantId)
    return [{ page: 1, widthPt: 595, heightPt: 842, png }]
  })
  const worker = createDocumentPreviewWorker({ database, keys, requests, resolve: async () => ({
    name: 'chromium', fullName: 'pdf-chromium/chromium', pluginId: 'pdf-chromium', configSchema: v.strictObject({}), render, rasterize,
  }) })
  const provider = workerDocumentPreview({ database, keys, report: vi.fn() }, tenantId)
  const pages = await provider.renderPages(print, { dpi: 96 }, new AbortController().signal)
  expect(id).toMatch(/^[a-f0-9-]{36}$/u)
  expect(render.mock.calls).toEqual([[print, {}, expect.any(AbortSignal)]])
  expect(rasterize.mock.calls).toEqual([[pdf, { dpi: 96 }, {}, expect.any(AbortSignal)]])
  expect(pages).toEqual([{ page: 1, widthPt: 595, heightPt: 842, png }])
  expect(output).toBeUndefined()
})
