import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { loadPdfElementInspectors, registerPdfElementInspectors } from './element-modules.js'

test('registers editors and normalizers only for the approved names of the active plugin', async () => {
  const component = () => null
  const allowed = new Set(['demo/note', 'other/note'])
  const definition = { label: { en: 'Note' }, icon: 'square', propsSchema: v.strictObject({ text: v.string().trim() }), defaultProps: { text: '' } }
  const { inspectors, validators } = await registerPdfElementInspectors('demo', allowed, ({ pdfElements }) => {
    for (const name of ['note', 'demo/unlisted', 'other/note']) {
      pdfElements.register({ name, ...definition })
      pdfElements.registerInspector(name, component)
    }
  })
  expect([...inspectors]).toEqual([['demo/note', component]])
  expect([...validators.keys()]).toEqual(['demo/note'])
  expect(validators.get('demo/note')?.({ text: ' Example ' })).toEqual({ text: 'Example' })
  expect(validators.get('demo/note')?.({ text: 17 })).toBeUndefined()
})

test('keeps authorised defaults when a matching builder module is unavailable', async () => {
  const props = { text: 'Draft' }
  const catalogue = [{ name: 'demo/note', pluginId: 'demo', icon: 'square', label: { en: 'Note' }, defaultProps: props }]
  const elements = await loadPdfElementInspectors(catalogue, {
    '@wrongform/plugin-demo/builder': '/_plugins/other/1.0.0/builder.js',
  }, new AbortController().signal)
  expect(elements).toEqual([{ name: 'demo/note', label: { en: 'Note' }, defaultProps: props }])
})
