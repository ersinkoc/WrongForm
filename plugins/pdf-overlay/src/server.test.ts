import { createTestKernel } from '@wrongform/testing'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import manifest from '../wrongform.plugin.js'
import setup from './server.js'

test('loads the shipped PDF overlay provider and scopes its source inspector to an enabled workspace', async () => {
  const kernel = await createTestKernel({
    plugins: [{ manifest, options: { entries: { server: setup } } }],
    enabledPluginIds: tenant => new Set(tenant === 'enabled' ? [manifest.id] : []),
  })
  try {
    expect(kernel.plugins.status(manifest.id)).toEqual({ state: 'ready' })
    expect(await kernel.registries.pdfOverlays.forTenant('disabled')).toEqual([])
    const [overlay] = await kernel.registries.pdfOverlays.forTenant('enabled')
    if (!overlay) expect.unreachable('Missing overlay provider')
    expect(overlay.fullName).toBe('pdf-overlay/overlay')
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([595, 842])
    pdf.getForm().createTextField('Form.ApplicantName').addToPage(page, { x: 25, y: 120, width: 230, height: 24 })
    const bytes = await pdf.save()
    const info = await kernel.runForTenant('enabled', () => overlay.inspect(bytes, [{ key: 'name', label: 'Applicant name' }], new AbortController().signal))
    expect(info).toEqual({ pages: [{ index: 0, widthPt: 595, heightPt: 842 }],
      fields: [{ name: 'Form.ApplicantName', kind: 'text', readOnly: false, suggestedKey: 'name' }] })
    const baseFileId = 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0'
    expect(overlay.plan({ baseFileId, pages: info.pages, font: { family: 'sans', color: '#000000', sizePt: 11 },
      placements: [{ id: 'verify', page: 0, rect: { xPt: 20, yPt: 40, widthPt: 50, heightPt: 50 },
        align: 'left', fit: 'shrink', binding: { kind: 'qr', content: 'verify' } }],
    })).toEqual({ baseFileId, fontFamily: 'sans', verification: true })
  } finally { await kernel.stop() }
})
