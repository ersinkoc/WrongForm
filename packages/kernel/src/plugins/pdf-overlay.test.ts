import { v } from '@oxog/vld'
import type { PdfOverlayDef, PdfOverlayRenderSource } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { WfError } from '../errors.js'
import { bindPdfOverlay } from './pdf-overlay.js'

const baseFileId = 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0'
const definition = { baseFileId }
const bytes = new TextEncoder().encode('%PDF-1.7')
const source: PdfOverlayRenderSource = {
  source: bytes, fonts: {}, values: {}, context: {}, locale: 'tr', functions: new Map(),
  display: () => undefined, readImage: () => undefined, encodeQr: () => undefined, signal: new AbortController().signal,
}
const info = { pages: [{ index: 0, widthPt: 595, heightPt: 842 }], fields: [] }
const plan = { baseFileId, fontFamily: 'sans', verification: true } as const

function fixture() {
  const contribution = {
    name: 'overlay', definitionSchema: v.strictObject({ baseFileId: v.string().min(1) }),
    inspect: vi.fn<PdfOverlayDef<typeof definition>['inspect']>(async () => info),
    preview: vi.fn<PdfOverlayDef<typeof definition>['preview']>(async () => bytes),
    plan: vi.fn<PdfOverlayDef<typeof definition>['plan']>(() => plan),
    validateSource: vi.fn<NonNullable<PdfOverlayDef<typeof definition>['validateSource']>>(async () => true),
    render: vi.fn<PdfOverlayDef<typeof definition>['render']>(async () => bytes),
  } satisfies PdfOverlayDef<typeof definition>
  let active = true
  const requireActive = () => { if (!active) throw new WfError('plugin.permission_denied', 'Registration revoked') }
  return { contribution, requireActive, revoke() { active = false } }
}

test('validates contributions, definitions, plans, inspected pages and returned bytes', async () => {
  const { contribution, requireActive } = fixture()
  expect(() => bindPdfOverlay({ ...contribution, name: 'invalid/name' }, requireActive)).toThrow(
    expect.objectContaining({ code: 'plugin.invalid_contribution' }),
  )
  const overlay = bindPdfOverlay(contribution, requireActive)
  if (!overlay.validateSource) expect.unreachable('Expected the source validator')
  expect(() => overlay.plan({ baseFileId: 23 })).toThrow(expect.objectContaining({ code: 'validation.document_template' }))
  expect(contribution.plan).not.toHaveBeenCalled()
  expect(overlay.plan(definition)).toEqual(plan)
  contribution.plan.mockReturnValueOnce({ ...plan, baseFileId: '/unapproved/file' })
  expect(() => overlay.plan(definition)).toThrow(expect.objectContaining({ code: 'plugin.invalid_contribution' }))
  await expect(overlay.inspect(bytes, [], source.signal)).resolves.toEqual(info)
  contribution.inspect.mockResolvedValueOnce({ ...info, pages: [{ index: 1, widthPt: 595, heightPt: 842 }] })
  await expect(overlay.inspect(bytes, [], source.signal)).rejects.toMatchObject({ code: 'plugin.invalid_contribution' })
  contribution.inspect.mockResolvedValueOnce({ ...info, fields: [{ name: 'Name', kind: 'text', readOnly: false, suggestedKey: 'foreign' }] })
  await expect(overlay.inspect(bytes, [{ key: 'allowed' }], source.signal)).rejects.toMatchObject({ code: 'plugin.invalid_contribution' })
  await expect(overlay.preview(bytes, 1, source.signal)).resolves.toBe(bytes)
  await expect(overlay.preview(bytes, 50, source.signal)).rejects.toMatchObject({ code: 'validation.pdf_page' })
  expect(contribution.preview).toHaveBeenCalledExactlyOnceWith(bytes, 1, source.signal)
  await expect(overlay.validateSource({ baseFileId: 23 }, bytes, source.signal)).rejects.toMatchObject({ code: 'validation.document_template' })
  expect(contribution.validateSource).not.toHaveBeenCalled()
  await expect(overlay.validateSource(definition, bytes, source.signal)).resolves.toBe(true)
  contribution.validateSource.mockResolvedValueOnce(false)
  await expect(overlay.validateSource(definition, bytes, source.signal)).resolves.toBe(false)
  await expect(overlay.render(definition, source)).resolves.toBe(bytes)
  contribution.render.mockResolvedValueOnce(new Uint8Array(0))
  await expect(overlay.render(definition, source)).rejects.toMatchObject({ code: 'plugin.invalid_contribution' })
})

test('applies cancellation and registration revocation to inspection and production', async () => {
  const { contribution, requireActive, revoke } = fixture()
  const overlay = bindPdfOverlay(contribution, requireActive)
  if (!overlay.validateSource) expect.unreachable('Expected the source validator')
  const signal = AbortSignal.abort()
  await expect(overlay.inspect(bytes, [], signal)).rejects.toMatchObject({ name: 'AbortError' })
  await expect(overlay.render(definition, { ...source, signal })).rejects.toMatchObject({ name: 'AbortError' })
  expect(contribution.inspect).not.toHaveBeenCalled()
  expect(contribution.render).not.toHaveBeenCalled()
  await expect(overlay.validateSource(definition, bytes, signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(contribution.validateSource).not.toHaveBeenCalled()
  const pending = overlay.render(definition, source)
  const validation = overlay.validateSource(definition, bytes, source.signal)
  revoke()
  await expect(validation).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(pending).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(overlay.inspect(bytes, [], source.signal)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('keeps existing overlay providers usable without publishing validation', async () => {
  const { contribution, requireActive } = fixture()
  const { name, definitionSchema, inspect, preview, plan, render } = contribution
  const overlay = bindPdfOverlay({ name, definitionSchema, inspect, preview, plan, render }, requireActive)
  expect(overlay.validateSource).toBeUndefined()
  await expect(overlay.render(definition, source)).resolves.toBe(bytes)
})
