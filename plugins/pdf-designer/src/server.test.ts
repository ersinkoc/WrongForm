import { standardFunctions } from '@wrongform/plugin-sdk'
import type { PdfLayoutRenderSource } from '@wrongform/plugin-sdk'
import { createTestKernel } from '@wrongform/testing'
import { expect, test } from 'vitest'
import manifest from '../wrongform.plugin.js'
import setup from './server.js'

test('plans deduplicated local assets and renders the registered designed layout', async () => {
  const kernel = await createTestKernel({
    plugins: [{ manifest, options: { entries: { server: setup } } }],
    enabledPluginIds: tenant => new Set(tenant === 'enabled' ? [manifest.id] : []),
  })
  try {
    expect(kernel.plugins.status(manifest.id)).toEqual({ state: 'ready' })
    const [layout] = await kernel.registries.pdfLayouts.forTenant('enabled')
    if (!layout) expect.unreachable('Missing designer layout')
    expect(layout.fullName).toBe('pdf-designer/designed')
    expect(await kernel.registries.pdfLayouts.forTenant('disabled')).toEqual([])

    const marginsMm = { top: 16, right: 16, bottom: 16, left: 16 }
    const definition = {
      paper: 'A4', orientation: 'portrait', marginsMm,
      styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
      header: [{ type: 'image', source: { tenantLogo: true }, widthMm: 27 }], footer: [{ type: 'qr', content: 'verify', sizeMm: 25 }],
      body: [
        { type: 'text', content: { tr: 'Belge {{ $submission.number }}' } },
        { type: 'conditional', when: 'true', children: [{ type: 'image', source: { fileId: 'fl_fixture' }, widthMm: 30 }] },
        { type: 'image', source: { fileId: 'fl_fixture' }, widthMm: 25 },
        { type: 'field', key: 'name', display: 'labelValue' },
      ],
    }
    expect(layout.plan(definition)).toEqual({ publishedFileIds: ['fl_fixture'], tenantLogo: true, verification: true })
    expect(layout.validatePublication?.(definition)).toBe(true)
    for (const invalid of [
      { ...definition, firstPageHeader: [{ type: 'text', content: { tr: 'Belge', en: '{{ total + }}' } }] },
      { ...definition, body: [{ type: 'columns', widthsPct: [100], columns: [[{ type: 'conditional', when: '(',
        children: [{ type: 'divider' }] }]] }] },
      { ...definition, body: [{ type: 'table', source: { repeatKey: 'lines' }, columns: [
        { header: { tr: 'Toplam' }, value: '$item.', widthPct: 100 },
      ] }] },
      { ...definition, footer: [{ type: 'qr', content: '(', sizeMm: 25 }] },
    ]) {
      expect(() => layout.plan(invalid)).not.toThrow()
      expect(layout.validatePublication?.(invalid)).toBe(false)
    }
    const source: PdfLayoutRenderSource = {
      values: { name: 'Deniz' }, context: { submission: { number: 42 } }, defaultLocale: 'tr', direction: 'ltr',
      functions: new Map(standardFunctions.map(def => [def.name, def])),
      assets: { 'image/fixture.png': Uint8Array.of(1) },
      tenant: { name: 'Örnek Atölye' }, form: { title: 'Malzeme teslim', version: 1, locale: 'tr' },
      submission: { id: 'example', number: 42, createdAt: '2026-03-16T08:30:12Z', status: 'new', statusLabel: 'Yeni' },
      options: { showEmpty: false, paper: 'A4', orientation: 'portrait', marginsMm },
      readField: key => key === 'name' ? { label: 'Ad', value: 'Deniz' } : undefined,
      readPublishedImage: id => id === 'fl_fixture' ? { path: 'image/fixture.png', alt: 'Örnek görsel' } : undefined,
      readFieldImage: () => undefined, encodeQr: () => undefined, renderElement: () => '',
    }
    const result = await kernel.runForTenant('enabled', () => layout.render(definition, source))
    expect(result.metadataAt).toBe(source.submission.createdAt)
    expect(result.html).toContain('<p>Belge 42</p>')
    expect(result.html).toContain('<img src="/image/fixture.png"')
    expect(result.html).toContain('<dt>Ad</dt><dd>Deniz</dd>')
    expect(result.assets).toEqual(source.assets)
  } finally { await kernel.stop() }
})
