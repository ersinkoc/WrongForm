import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { RichTextControl } from './rich-text-control.js'
import { richTextField } from './types/richtext.js'
import type { RichDoc, RichTextProps } from './types/richtext.js'

const props = richTextField.propsSchema.parse({})
const labels: Readonly<Record<string, string>> = {
  'form.richBold': 'Bold', 'form.richItalic': 'Italic', 'form.richBullets': 'Bulleted list', 'form.richNumbered': 'Numbered list',
  'form.richLink': 'Link', 'form.richLinkAddress': 'Web address', 'form.richLinkApply': 'Add link', 'form.richFormatting': 'Formatting',
}
const state = { visible: true, enabled: true, readonly: false, required: false, value: null, issues: [] }

function Sample({ mode }: Pick<FieldRendererProps<RichTextProps, RichDoc>, 'mode'>) {
  const [value, setValue] = useState<RichDoc | null>(null)
  return <>
    <span id="note-label">Team note</span>
    <RichTextControl state={state} mode={mode} locale="en" t={key => labels[key] ?? key} value={value}
      onChange={setValue} onBlur={() => {}} placeholder="Write a note"
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/richtext', typeVersion: 1, props, layout: { span: 12 }, key: 'note' }}
      props={props} ids={{ input: 'note', label: 'note-label', description: 'note-help', error: 'note-error' }}
      uploads={{ async upload() { throw new Error('No file field') } }} dataSource={async () => []} />
    <output data-testid="rich-answer">{JSON.stringify(value)}</output>
  </>
}

test('formats a selected answer with the keyboard, adds a link and preserves an ordered list', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample mode="fill" />))
    const editor = page.getByRole('textbox', { name: 'Team note' })
    await userEvent.click(editor)
    await userEvent.keyboard('Updates')
    await userEvent.keyboard('{Control>}a{/Control}')
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
    const bold = toolbar.getByRole('button', { name: 'Bold' })
    const boldButton = await bold.element()
    if (!(boldButton instanceof HTMLButtonElement)) expect.unreachable()
    boldButton.focus()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(toolbar.getByRole('button', { name: 'Italic' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(bold).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => document.getElementById('note')?.querySelector('strong')?.textContent).toBe('Updates')
    await userEvent.click(toolbar.getByRole('button', { name: 'Link' }))
    await page.getByRole('textbox', { name: 'Web address' }).fill('https://example.test/guide')
    await userEvent.click(page.getByRole('button', { name: 'Add link' }))
    await expect.poll(() => document.getElementById('note')?.querySelector('a')?.getAttribute('href')).toBe('https://example.test/guide')
    await userEvent.click(toolbar.getByRole('button', { name: 'Numbered list' }))
    await expect.poll(() => document.getElementById('note')?.querySelector('ol li')?.textContent).toBe('Updates')
    const answer: unknown = JSON.parse((await page.getByTestId('rich-answer').element()).textContent ?? 'null')
    expect(answer).toEqual({ blocks: [{ kind: 'list', ordered: true, items: [[{ text: 'Updates', bold: true, href: 'https://example.test/guide' }]] }] })
    flushSync(() => root.render(<Sample mode="readonly" />))
    await expect.element(editor).toHaveAttribute('aria-readonly', 'true')
    await expect.element(editor.getByRole('link')).toHaveTextContent('Updates')
    await expect.element(editor.getByRole('listitem')).toHaveTextContent('Updates')
    await expect.element(toolbar).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove() }
})

test('pastes only plain clipboard text and displays its markup characters literally', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample mode="fill" />))
    const editor = page.getByRole('textbox', { name: 'Team note' })
    await userEvent.click(editor)
    const element = await editor.element()
    const clipboard = new DataTransfer()
    clipboard.setData('text/html', '<strong>Formatted clipboard note</strong>')
    const paste = () => element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    expect(paste()).toBe(false)
    await expect.element(page.getByTestId('rich-answer')).toHaveTextContent('null')

    const text = '<em>Plain clipboard note</em>'
    clipboard.setData('text/plain', text)
    expect(paste()).toBe(false)
    await expect.element(editor).toHaveTextContent(text)
    expect(element.querySelector('strong, em')).toBeNull()
    await expect.poll(async () => JSON.parse((await page.getByTestId('rich-answer').element()).textContent ?? 'null'))
      .toEqual({ blocks: [{ kind: 'paragraph', runs: [{ text }] }] })

    flushSync(() => root.render(<Sample mode="readonly" />))
    await expect.element(editor).toHaveAttribute('aria-readonly', 'true')
    await expect.element(editor).toHaveTextContent(text)
    expect((await editor.element()).querySelector('strong, em')).toBeNull()
  } finally { root.unmount(); host.remove() }
})
