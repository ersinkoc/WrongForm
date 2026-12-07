import { v } from '@oxog/vld'
import { createRegistryCatalog } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { AiGatewayScope } from '../gateway.js'
import { digitizePdfImages, prepareDigitizeProposal } from './generate.js'

const scope = { tenantId: 'tenant', requestId: 'digitize-fixture' }
const registries = createRegistryCatalog(() => new Set())
const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
  ai: { description: 'Short input', digitize: { type: 'text' } } }
registries.fields.registerForReload('fixture-forms', field)
const enabled = new Set(['fixture-forms'])
const pdf = Buffer.from('%PDF-fixture')
const png = Buffer.alloc(24, 0)
Buffer.from('89504e470d0a1a0a', 'hex').copy(png)
png.writeUInt32BE(1400, 16)
png.writeUInt32BE(2000, 20)

test('prepares PDF pages through the active renderer with the digitization bounds', async () => {
  const renderer = vi.fn(async () => [{ page: 1, png, widthPt: 610, heightPt: 1008 }])
  await expect(digitizePdfImages(pdf, renderer)).resolves.toEqual([{ type: 'image', mime: 'image/png', data: png }])
  expect(renderer).toHaveBeenCalledExactlyOnceWith(pdf, { dpi: 150, maxSourcePages: 20, maxDimension: 2000 }, {}, undefined)
  await expect(digitizePdfImages(Buffer.from('not a PDF'), renderer)).rejects.toMatchObject({ code: 'validation.digitize_source' })
  expect(renderer).toHaveBeenCalledOnce()
  renderer.mockResolvedValueOnce([{ page: 2, png, widthPt: 610, heightPt: 1008 }])
  await expect(digitizePdfImages(pdf, renderer)).rejects.toMatchObject({ code: 'validation.digitize_source' })
})

test('keeps extracted coordinates and generates an unapplied candidate through the builder tools', async () => {
  const image = { type: 'image', mime: 'image/png', data: png } as const
  const bbox = { x: 0.1, y: 0.2, w: 0.4, h: 0.1 }
  const chat = vi.fn<(scope: AiGatewayScope, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* (_scope, input) {
    if (input.feature === 'digitize') {
      yield { type: 'text', delta: JSON.stringify({ title: 'Intake', fields: [
        { label: 'Contact person', type: 'text', box: [100, 200, 500, 300], required: true },
      ] }) }
    } else {
      expect(input.feature).toBe('builder.generate')
      const instruction = input.messages.at(-1)?.content
      expect(instruction).toEqual(expect.stringContaining('"target":{"type":"fixture-forms/text","version":1}'))
      expect(instruction).not.toEqual(expect.stringContaining('bbox'))
      const overview = input.messages[1]?.content
      const page = typeof overview === 'string' ? /^page (pg_[0-9A-HJKMNP-TV-Z]{1,26})/mu.exec(overview)?.[1] : undefined
      if (!page) return expect.unreachable('Expected the new draft page')
      yield { type: 'toolCall', id: 'tool', name: 'propose_changes', inputDelta: JSON.stringify({
        summary: 'Contact intake', ops: [{ kind: 'node.insert', parent: { page }, index: 0, descendants: [],
          node: { id: '$new:contact', kind: 'field', type: 'fixture-forms/text', typeVersion: 1, key: 'contact',
            props: {}, label: { en: 'Contact person' }, layout: { span: 12 }, logic: { required: true } } }],
      }) }
    }
    yield { type: 'done' }
  })
  const { extraction, events } = await prepareDigitizeProposal({ chat }, registries, scope, [image], {
    locale: 'en', tenantLocale: 'en-US', mode: 'single', enabled,
  })
  expect(extraction.sections[0]?.items[0]).toMatchObject({ sourceId: '1:1', origins: [{ page: 1, bbox }] })
  const results = []
  for await (const event of events) results.push(event)
  const proposal = results.find(event => event.type === 'proposal')
  expect(proposal?.transaction).toMatchObject({ source: 'ai', baseRev: 0, label: 'Contact intake' })
  expect(Object.values(proposal?.preview.nodes ?? {})).toMatchObject([{ key: 'contact', label: { en: 'Contact person' }, logic: { required: true } }])
  expect(chat.mock.calls.map(([, request]) => request.feature)).toEqual(['digitize', 'builder.generate'])
})

test('does not request form generation after an empty extraction', async () => {
  const chat = vi.fn<(scope: AiGatewayScope, input: AiChatRequest) => AsyncIterable<AiChunk>>(async function* () {
    yield { type: 'text', delta: '{"title":"","fields":[]}' }
    yield { type: 'done' }
  })
  await expect(prepareDigitizeProposal({ chat }, registries, scope, [{ type: 'image', mime: 'image/png', data: png }],
    { locale: 'en', tenantLocale: 'en-US', mode: 'single', enabled })).rejects.toMatchObject({ code: 'validation.digitize_empty' })
  expect(chat).toHaveBeenCalledOnce()
})
