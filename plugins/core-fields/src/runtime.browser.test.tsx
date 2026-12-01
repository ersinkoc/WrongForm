import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { LongText, ShortText } from './runtime.js'
import { textField } from './types/text.js'

const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }
type Mode = FieldRendererProps<unknown, string>['mode']

function ControlSample({ mode }: { readonly mode: Mode }) {
  const [reference, setReference] = useState<string | null>(null)
  const [notes, setNotes] = useState<string | null>(null)
  const props = textField.propsSchema.parse({ mask: '##-##', inputMode: 'numeric' })
  const context = {
    state, mode, locale: 'en', t: (key: string) => key,
    uploads: { async upload() { throw new Error('No file field') } }, dataSource: async () => [],
    onBlur: () => {},
  }
  return <main>
    <label htmlFor="reference" id="reference-label">Reference</label>
    <ShortText {...context} props={props} value={reference} placeholder="12-34"
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props, layout: { span: 12 }, key: 'reference' }}
      ids={{ input: 'reference', label: 'reference-label', description: 'reference-help', error: 'reference-error' }}
      control={{ required: true, 'aria-describedby': 'reference-help' }} onChange={value => setReference(textField.normalize?.(value, props) ?? null)} />
    <p id="reference-help">Use four characters.</p>
    <label htmlFor="notes" id="notes-label">Notes</label>
    <LongText {...context} props={{ rows: 4, autoGrow: true }} value={notes}
      node={{ id: 'nd_02', kind: 'field', type: 'core-fields/textarea', typeVersion: 1, props: {}, layout: { span: 12 }, key: 'notes' }}
      ids={{ input: 'notes', label: 'notes-label', description: 'notes-description', error: 'notes-error' }} onChange={setNotes} />
  </main>
}

test('keeps masked input editable and exposes both fields to keyboard and assistive technology', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<ControlSample mode="fill" />))
    const reference = page.getByRole('textbox', { name: 'Reference' })
    const notes = page.getByRole('textbox', { name: 'Notes' })
    await expect.element(reference).toHaveAccessibleDescription('Use four characters.')
    await expect.element(reference).toHaveAttribute('placeholder', '12-34')
    await expect.element(reference).toBeRequired()
    await userEvent.tab()
    await expect.element(reference).toHaveFocus()
    await userEvent.keyboard('1234')
    await expect.element(reference).toHaveValue('1234')
    await userEvent.tab()
    await expect.element(notes).toHaveFocus()
    await expect.element(reference).toHaveValue('12-34')
    const originalHeight = notes.element().getBoundingClientRect().height
    await notes.fill('a\nb\nc\nd\ne\nf\ng\nh\ni')
    expect(notes.element().getBoundingClientRect().height).toBeGreaterThan(originalHeight)
    flushSync(() => root.render(<ControlSample mode="readonly" />))
    await expect.element(reference).toHaveAttribute('readonly')
    await expect.element(notes).toHaveAttribute('readonly')
  } finally { root.unmount(); host.remove() }
})
