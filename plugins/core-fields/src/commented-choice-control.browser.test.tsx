import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { CheckboxesCommentControl, RadioCommentControl } from './commented-choice-control.js'
import { checkboxesCommentField, radioCommentField } from './types/commented-choice.js'
import type { CommentedAnswer } from './types/commented-choice.js'

const choices = [
  { value: 'price', label: { en: 'Price' }, comment: 'required', commentLabel: { en: 'What is a fair price?' } },
  { value: 'speed', label: { en: 'Speed' } }, { value: 'nothing', label: { en: 'Nothing' }, comment: 'none' },
]
const singleProps = radioCommentField.propsSchema.parse({ choices })
const multipleProps = checkboxesCommentField.propsSchema.parse({ choices, columns: 2 })

function common(input: string, mode: FieldRendererProps<unknown, unknown>['mode']) {
  return {
    mode, locale: 'en', t: (key: string, params?: Readonly<Record<string, unknown>>) => key === 'form.optionComment' ? `Comment on ${String(params?.option)}` : key,
    onBlur: () => {}, ids: { input, label: `${input}-label`, description: `${input}-help`, error: `${input}-error` },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  }
}

function Sample({ mode = 'fill' }: { readonly mode?: 'fill' | 'readonly' }) {
  const [reason, setReason] = useState<CommentedAnswer<string> | null>(null)
  const [topics, setTopics] = useState<CommentedAnswer<string[]> | null>(null)
  const state = { visible: true, enabled: true, readonly: false, required: false, value: null }
  const node = { kind: 'field', typeVersion: 1, layout: { span: 12 } } as const
  return <main>
    <p id="reason-label">Reason</p>
    <RadioCommentControl {...common('reason', mode)} props={singleProps} value={reason} state={{ ...state, issues: [] }}
      onChange={value => setReason(radioCommentField.normalize?.(value, singleProps) ?? null)}
      node={{ ...node, id: 'nd_01', type: 'core-fields/radio-comment', key: 'reason', props: singleProps }} />
    <p id="topics-label">Topics</p>
    <CheckboxesCommentControl {...common('topics', mode)} props={multipleProps} value={topics}
      state={{ ...state, issues: [{ code: 'x', message: 'x', path: ['topics', 'comments', 'price'] }] }}
      onChange={value => setTopics(checkboxesCommentField.normalize?.(value, multipleProps) ?? null)}
      node={{ ...node, id: 'nd_02', type: 'core-fields/checkboxes-comment', key: 'topics', props: multipleProps }} />
    <output>{JSON.stringify({ reason, topics })}</output>
  </main>
}

test('shows a comment only for chosen options and drops it with the choice', async () => {
  await page.viewport(360, 800)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const answer = () => JSON.parse(page.getByRole('status').element().textContent) as unknown
  try {
    flushSync(() => root.render(<Sample />))
    const reason = page.getByRole('radiogroup', { name: 'Reason' })
    expect(host.querySelector('textarea')).toBeNull()
    await reason.getByRole('radio', { name: 'Speed' }).click()
    const speed = reason.getByRole('textbox', { name: 'Comment on Speed' })
    await speed.click()
    await userEvent.keyboard(' Too slow')
    await expect.element(speed).toHaveValue(' Too slow')
    await reason.getByRole('radio', { name: 'Price' }).click()
    const price = reason.getByRole('textbox', { name: 'What is a fair price?' })
    await expect.element(price).toBeRequired()
    expect(speed.query()).toBeNull()
    expect(answer()).toEqual({ reason: { selected: 'price', comments: {} }, topics: null })
    await reason.getByRole('radio', { name: 'Speed' }).click()
    await expect.element(speed).toHaveValue(' Too slow')
    await reason.getByRole('radio', { name: 'Nothing' }).click()
    expect(host.querySelector('textarea')).toBeNull()

    const topics = page.getByRole('group', { name: 'Topics' })
    await topics.getByRole('checkbox', { name: 'Price' }).click()
    await topics.getByRole('checkbox', { name: 'Speed' }).click()
    await topics.getByRole('textbox', { name: 'What is a fair price?' }).fill('5')
    await topics.getByRole('textbox', { name: 'Comment on Speed' }).fill('Slow')
    await expect.element(topics.getByRole('textbox', { name: 'What is a fair price?' })).toHaveAttribute('aria-invalid', 'true')
    expect(answer()).toMatchObject({ topics: { selected: ['price', 'speed'], comments: { price: '5', speed: 'Slow' } } })
    await topics.getByRole('checkbox', { name: 'Speed' }).click()
    expect(answer()).toMatchObject({ topics: { selected: ['price'], comments: { price: '5' } } })
    expect(host.scrollWidth).toBeLessThanOrEqual(360)

    await topics.getByRole('checkbox', { name: 'Price' }).click()
    expect(answer()).toMatchObject({ topics: null })
    await topics.getByRole('checkbox', { name: 'Price' }).click()
    await expect.element(topics.getByRole('textbox', { name: 'What is a fair price?' })).toHaveValue('')
    flushSync(() => root.render(<Sample mode="readonly" />))
    await expect.element(topics.getByRole('textbox', { name: 'What is a fair price?' })).toHaveAttribute('readonly')
  } finally { root.unmount(); host.remove() }
})
