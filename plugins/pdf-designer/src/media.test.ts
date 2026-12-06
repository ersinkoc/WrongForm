import { standardFunctions } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import { renderDesignedBody } from './html.js'
import { designedTemplateSchema } from './model.js'

const base = {
  paper: 'A4', orientation: 'portrait', marginsMm: { top: 16, right: 16, bottom: 16, left: 16 },
  styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
  header: [], footer: [],
}
const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
const createInput = (values: { verifyPayload: string | number }) => ({
  evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'en', functions }),
  locale: 'en', defaultLocale: 'en', direction: 'ltr' as const, readField: () => undefined,
})

test('loads only approved local images and preserves a blank signature line', async () => {
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'image', source: { tenantLogo: true }, widthMm: 30, align: 'center' },
    { type: 'image', source: { fieldKey: 'portrait' }, widthMm: 40 },
    { type: 'image', source: { fieldKey: 'document' }, widthMm: 40 },
    { type: 'signatureBox', label: { en: 'Manager <signature>' }, fieldKey: 'manager', widthMm: 45 },
    { type: 'signatureBox', label: { en: 'Receiver signature' }, fieldKey: 'receiver', widthMm: 45 },
  ] })
  const assets = {
    'images/logo.png': Uint8Array.of(1),
    'forms/signature.png': Uint8Array.of(2),
    'https://host.test/photo.png': Uint8Array.of(3),
  }
  const input = {
    ...createInput({ verifyPayload: 'a' }), media: {
      assets,
      readImage: (source: { tenantLogo: true } | { fieldKey: string } | { fileId: string }) => {
        if ('tenantLogo' in source) return { path: 'images/logo.png', alt: '"Örnek" <logo>' }
        if ('fieldKey' in source && source.fieldKey === 'portrait') return { path: 'https://host.test/photo.png', alt: 'Photo' }
        return { path: 'images/missing.png', alt: 'Missing image' }
      },
      readSignature: (key: string) => key === 'manager' ? { path: 'forms/signature.png', alt: 'Signed' } : undefined,
      encodeQr: () => undefined,
    },
  }
  const output = await renderDesignedBody(template, input)
  expect(output.assets).toBe(assets)
  expect(output.html).toContain('<figure class="image" data-align="center"><img src="/images/logo.png" alt="&quot;Örnek&quot; &lt;logo&gt;"')
  expect(output.html).toContain('<img src="/forms/signature.png" alt="Signed"')
  expect(output.html).toContain('<figcaption>Manager &lt;signature&gt;</figcaption>')
  expect(output.html).toContain('<div class="signature-line"></div><figcaption>Receiver signature</figcaption>')
  expect(output.html).not.toMatch(/https:\/\/host|missing\.png/u)
})

test('uses the reserved URL and WFX string values when producing QR codes', async () => {
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'qr', content: 'verify', sizeMm: 25 }, { type: 'qr', content: 'verifyPayload', sizeMm: 30 },
  ] })
  const modules = new Uint8Array(21 ** 2)
  modules[0] = 1
  const encodeQr = vi.fn(() => ({ size: 21, modules }))
  const verificationUrl = 'https://forms.example.test/v/1ABCDEFGHJ'
  const media = { assets: {}, readImage: () => undefined, readSignature: () => undefined, encodeQr, verificationUrl }
  const { html } = await renderDesignedBody(template, { ...createInput({ verifyPayload: 'Örnek QR' }), media })
  expect(encodeQr.mock.calls).toEqual([[verificationUrl], ['Örnek QR']])
  expect(html).toContain('width="25mm" height="25mm" viewBox="0 0 29 29"')
  expect(html).toContain('width="30mm" height="30mm" viewBox="0 0 29 29"')
  expect(html).toContain('<path d="M4 4h1v1h-1z"/>')
  expect(html).not.toContain(verificationUrl)
  await expect(renderDesignedBody(template, { ...createInput({ verifyPayload: 82 }), media })).rejects.toThrow('Print QR requires a text value')
  await expect(renderDesignedBody(template, { ...createInput({ verifyPayload: 'Taşan değer' }), media: { ...media, encodeQr: () => undefined } }))
    .rejects.toThrow('The print value does not fit in a QR code')
})

test('bounds the combined output from many QR blocks before sending it to the renderer', async () => {
  const template = designedTemplateSchema.parse({ ...base,
    body: Array.from({ length: 10 }, () => ({ type: 'qr', content: 'verify', sizeMm: 25 })),
  })
  const encodeQr = vi.fn(() => ({ size: 177, modules: new Uint8Array(177 ** 2).fill(1) }))
  const media = { assets: {}, readImage: () => undefined, readSignature: () => undefined, encodeQr,
    verificationUrl: 'https://forms.example.test/v/1ABCDEFGHJ' }
  await expect(renderDesignedBody(template, { ...createInput({ verifyPayload: '' }), media }))
    .rejects.toThrow('Print HTML exceeds the renderer limit')
  expect(encodeQr.mock.calls.length).toBeLessThan(10)
})
