import { choiceListSchema, newBuilderNode, parseBuilderField } from '@wrongform/builder-core'
import type { Node, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldOptions } from './field-options.js'

const text = { type: 'object', additionalProperties: { type: 'string' } }
const propsSchema = {
  safeParse: (props: unknown) => ({ success: true as const, data: props as Record<string, unknown> }),
  toJSONSchema: () => ({ type: 'object', required: ['options', 'variant'], properties: {
    options: { type: 'array', minItems: 1, items: { type: 'object', required: ['value', 'label'],
      properties: { value: { type: 'string' }, label: text, description: text, image: { type: 'string' }, alt: text } } },
    variant: { type: 'string', enum: ['default', 'images'], default: 'default' },
  } }),
}
const options = [{ value: 'a', label: { en: 'Sea' } }, { value: 'b', label: { en: 'Hills' }, image: 'fil_old', alt: { en: 'Old', tr: 'Eski' } }]
const entry = parseBuilderField({ id: 'sample/choice', version: 1, label: { en: 'Choice' }, defaultProps: { options, variant: 'default' }, propsSchema: propsSchema.toJSONSchema() })
  ?? expect.unreachable('Expected field metadata')

test('sets, describes and removes option pictures only for the picture look', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const file = { fileId: 'fil_new', name: 'waves.png', mime: 'image/png', size: 10 }
  const media = {
    list: async () => ({ items: [file], nextCursor: null }), upload: () => Promise.reject(new Error('Unused')), preview: () => Promise.reject(new Error('Unused')),
  }
  const t = (key: string, params?: Readonly<Record<string, unknown>>) => params?.number ? `${key} ${String(params.number)}` : key
  const node = newBuilderNode(entry, 'en')
  const render = (current: Node) => flushSync(() => root.render(<FieldOptions node={current} definition={{ kind: 'field', propsSchema }}
    properties={entry.properties ?? []} locale="en" fieldData={undefined} references={() => []} t={t} media={media}
    planOptions={props => ({ ops: [{ kind: 'node.set', nodeId: current.id, path: ['props'], value: props }] })} save={save} />))
  try {
    render(node)
    expect(host.querySelectorAll('fieldset')).toHaveLength(1)
    await page.getByRole('combobox').click()
    await page.getByRole('option', { name: 'builder.option.images' }).or(page.getByRole('option', { name: 'images' })).click()
    const first = page.getByRole('group', { name: 'builder.choiceImage 1' })
    await first.getByRole('button', { name: 'builder.media.choose' }).click()
    await page.getByRole('button', { name: 'waves.png' }).click()
    await page.getByRole('button', { name: 'builder.media.use' }).click()
    await page.getByRole('textbox', { name: 'builder.choiceAlt 1' }).fill('Waves')
    await page.getByRole('textbox', { name: 'builder.choiceAlt 2' }).fill('Green hills')
    await page.getByRole('button', { name: 'builder.applyOptions' }).click()
    const saved = () => {
      const op = save.mock.lastCall?.[0][0]
      return op?.kind === 'node.set' ? op.value as { options: unknown; variant: string } : expect.unreachable('Expected saved options')
    }
    expect(saved().variant).toBe('images')
    expect(choiceListSchema.parse(saved().options)).toEqual([
      { value: 'a', label: { en: 'Sea' }, image: 'fil_new', alt: { en: 'Waves' } },
      { value: 'b', label: { en: 'Hills' }, image: 'fil_old', alt: { en: 'Green hills', tr: 'Eski' } },
    ])
    render({ ...node, props: { options, variant: 'images' } } as Node)
    await page.getByRole('group', { name: 'builder.choiceImage 2' }).getByRole('button', { name: 'builder.media.clear' }).click()
    await expect.element(page.getByRole('textbox', { name: 'builder.choiceAlt 2' })).not.toBeInTheDocument()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove() }
})
