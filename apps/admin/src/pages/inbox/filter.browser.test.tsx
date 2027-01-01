import { I18nProvider } from '@oxog/i18n-react'
import type { Cond, SubmissionQueryField } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { createAdminI18n } from '../../i18n.js'
import { FilterDialog } from './filter.js'

const fields: SubmissionQueryField[] = [{ field: 'number', kind: 'number' }, { field: 'status', kind: 'text' }]

test('builds a typed numeric condition and applies it with the original field key', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const onApply = vi.fn<(condition: Cond | undefined) => void>()
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}>
      <FilterDialog fields={fields} filter={undefined} label={field => field === 'number' ? 'Response number' : 'Status'} onApply={onApply} />
    </I18nProvider>))
    const trigger = page.getByRole('button', { name: 'Filters', exact: true })
    await trigger.click()
    const editor = page.getByRole('dialog', { name: 'Filters', exact: true })
    await editor.getByRole('button', { name: 'Add condition', exact: true }).click()
    await editor.getByRole('combobox', { name: 'Field', exact: true }).click()
    await page.getByRole('option', { name: 'Response number', exact: true }).click()
    const value = editor.getByRole('spinbutton', { name: 'Value', exact: true })
    await value.fill('42')
    await editor.getByRole('button', { name: 'Apply filters', exact: true }).click()
    await expect.element(editor).not.toBeInTheDocument()
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ and: [{ field: 'number', op: 'eq', value: 42 }] })
    await expect.element(trigger).toHaveFocus()
  } finally {
    root.unmount()
    host.remove()
  }
})

test('offers option names for a choice field and filters by the stored value', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const onApply = vi.fn<(condition: Cond | undefined) => void>()
  const leave: SubmissionQueryField = { field: 'values.leave', kind: 'text', label: { en: 'Leave type' },
    options: [{ value: 'annual', label: { en: 'Annual leave' } }, { value: 'personal', label: { en: 'Personal leave' } }] }
  const earlier: Cond = { and: [{ field: 'values.leave', op: 'eq', value: 'removed' }] }
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}>
      <FilterDialog fields={[leave]} filter={earlier} label={() => 'Leave type'} onApply={onApply} />
    </I18nProvider>))
    await page.getByRole('button', { name: /Filters/u }).click()
    const editor = page.getByRole('dialog', { name: 'Filters', exact: true })
    const value = editor.getByRole('combobox', { name: 'Value', exact: true })
    await expect.element(value).toHaveTextContent('removed')
    await value.click()
    await page.getByRole('option', { name: 'Personal leave', exact: true }).click()
    await editor.getByRole('button', { name: 'Apply filters', exact: true }).click()
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ and: [{ field: 'values.leave', op: 'eq', value: 'personal' }] })
  } finally {
    root.unmount()
    host.remove()
  }
})
