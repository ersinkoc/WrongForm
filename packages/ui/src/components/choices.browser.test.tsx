import axe from 'axe-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Card, Checkbox, CheckboxGroup, DatePicker, DirectionProvider, Field, MultiSelect, RadioGroup, Select, Slider, SliderThumb, Switch, Textarea, themeAttributes } from '../index.js'
import '../tokens.css'

const choices = [
  { value: 'starter', label: 'Starter' },
  { value: 'retired', label: 'Retired', disabled: true },
  { value: 'business', label: 'Business' },
]

function Choices({ dir }: { dir: 'ltr' | 'rtl' }) {
  const [limit, setLimit] = useState([20])
  const [plan, setPlan] = useState('starter')
  return (
    <main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
      <DirectionProvider dir={dir}>
        <Card><form aria-label="Account preferences">
          <Field label="Plan" description="Choose a plan." required>
            {field => <Select name="plan" options={choices} triggerProps={field} value={plan} onValueChange={setPlan} />}
          </Field>
          <Field label="Digest">{field => <Checkbox {...field} name="digest" defaultChecked="indeterminate" />}</Field>
          <Field label="Reminder">{field => <Switch {...field} name="reminder" />}</Field>
          <RadioGroup aria-label="Billing" name="billing" defaultValue="starter" options={choices} orientation="horizontal" />
          <Slider name="limit" value={limit} onValueChange={setLimit} min={0} max={100} step={10}>
            <SliderThumb label="Limit" />
          </Slider>
        </form></Card>
      </DirectionProvider>
    </main>
  )
}

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test('formats dates and selected choices for a private-use form language', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<>
      <Field label="Date">{field => <DatePicker value="2000-01-03" locale="x-tenant" triggerProps={field} onValueChange={() => {}}
        label={{ calendar: 'Choose a date', year: 'Year', previousMonth: 'Previous month', nextMonth: 'Next month', clear: 'Clear date' }} />}</Field>
      <Field label="Plans">{field => <MultiSelect value={['starter', 'business']} options={choices} locale="x-tenant"
        placeholder="Choose plans" triggerProps={field} onValueChange={() => {}} />}</Field>
    </>))
    const date = page.getByRole('button', { name: 'Date' })
    await expect.element(date).toHaveTextContent('Jan 3, 2000')
    await expect.element(page.getByRole('button', { name: 'Plans' })).toHaveAccessibleDescription('Starter and Business')
    await date.click()
    const dialog = page.getByRole('dialog', { name: 'Choose a date' })
    await expect.element(dialog.getByRole('button', { name: 'Monday, January 3, 2000' })).toHaveFocus()
    expect((await axe.run(dialog.element(), { runOnly: tags })).violations).toEqual([])
  } finally {
    root.unmount()
    host.remove()
  }
})

test.each(['light', 'dark'] as const)('keeps button and picture choices readable while hovered in %s mode', async mode => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const renderMedia = ({ label }: { readonly label: string }) => <span role="img" aria-label={`Photo of ${label}`} />
  try {
    flushSync(() => root.render(<Card {...themeAttributes({ mode })}>
      <RadioGroup aria-label="Plan" value="business" options={choices} appearance="buttons" />
      <CheckboxGroup aria-label="Plans" value={['business']} options={choices} appearance="buttons" onValueChange={() => {}} />
      <CheckboxGroup aria-label="Pictures" value={['business']} options={choices} appearance="images" renderMedia={renderMedia} onValueChange={() => {}} />
    </Card>))
    for (const option of [page.getByRole('radio', { name: 'Business' }), page.getByRole('group', { name: 'Plans' }).getByRole('checkbox', { name: 'Business' }),
      page.getByRole('checkbox', { name: 'Photo of Business Business' })]) {
      await option.hover()
      await Promise.all(host.getAnimations({ subtree: true }).map(animation => animation.finished))
      expect((await axe.run(host, { runOnly: tags })).violations).toEqual([])
    }
  } finally {
    root.unmount()
    host.remove()
  }
})

test('places details below their option without changing its name', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const renderDetail = ({ value, label }: { readonly value: string; readonly label: string }) =>
    value === 'business' ? <Textarea aria-label={`Comment on ${label}`} /> : null
  try {
    flushSync(() => root.render(<>
      <RadioGroup aria-label="Plan" value="business" options={choices} renderDetail={renderDetail} />
      <CheckboxGroup aria-label="Plans" value={['business']} options={choices} renderDetail={renderDetail} onValueChange={() => {}} />
    </>))
    for (const [group, role] of [[page.getByRole('radiogroup', { name: 'Plan' }), 'radio'], [page.getByRole('group', { name: 'Plans' }), 'checkbox']] as const) {
      await expect.element(group.getByRole(role, { name: 'Business', exact: true })).toBeChecked()
      const detail = group.getByRole('textbox', { name: 'Comment on Business' })
      await detail.click()
      await userEvent.keyboard('a b{ArrowDown}')
      await expect.element(detail).toHaveValue('a b')
      await expect.element(detail).toHaveFocus()
    }
    expect((await axe.run(host, { runOnly: tags })).violations).toEqual([])
  } finally {
    root.unmount()
    host.remove()
  }
})

test.each(['ltr', 'rtl'] as const)('checks keyboard, form values and accessibility in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Choices dir={dir} />))
    const form = host.querySelector('form')
    if (!form) throw new Error('Form did not mount')
    const plan = page.getByRole('combobox', { name: 'Plan' })
    const digest = page.getByRole('checkbox', { name: 'Digest' })
    const reminder = page.getByRole('switch', { name: 'Reminder' })
    const starter = page.getByRole('radio', { name: 'Starter' })
    const business = page.getByRole('radio', { name: 'Business' })
    const limit = page.getByRole('slider', { name: 'Limit' })
    await expect.element(plan).toHaveAccessibleDescription('Choose a plan.')
    await expect.element(plan).toHaveAttribute('aria-required', 'true')
    await expect.element(digest).toHaveAttribute('aria-checked', 'mixed')
    expect((await axe.run(form, { runOnly: tags })).violations).toEqual([])

    await userEvent.tab()
    await expect.element(plan).toHaveFocus()
    expect(getComputedStyle(plan.element()).outlineWidth).toBe('2px')
    await userEvent.keyboard('{Enter}')
    const listbox = page.getByRole('listbox')
    await expect.element(listbox).toBeVisible()
    expect(getComputedStyle(listbox.element()).colorScheme).toBe(dir === 'rtl' ? 'dark' : 'light')
    expect((await axe.run(listbox.element(), { runOnly: tags })).violations).toEqual([])
    await expect.element(page.getByRole('option', { name: 'Retired' })).toHaveAttribute('aria-disabled', 'true')
    await expect.element(page.getByRole('option', { name: 'Starter' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: 'Business' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(plan).toHaveFocus()
    await expect.element(plan).toHaveTextContent('Business')

    await userEvent.tab()
    await expect.element(digest).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(digest).toBeChecked()
    await userEvent.tab()
    await expect.element(reminder).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(reminder).toBeChecked()
    await userEvent.tab()
    await expect.element(starter).toHaveFocus()
    const arrow = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    // Radix roving focus moves to the next item asynchronously while the key is held.
    await userEvent.keyboard(`{${arrow}>}`)
    try {
      await expect.element(business).toBeChecked()
    } finally {
      await userEvent.keyboard(`{/${arrow}}`)
    }
    await userEvent.tab()
    await expect.element(limit).toHaveFocus()
    await userEvent.keyboard(`{${arrow}}`)
    await expect.element(limit).toHaveAttribute('aria-valuenow', '30')
    expect(Object.fromEntries(new FormData(form))).toEqual({
      plan: 'business', digest: 'on', reminder: 'on', billing: 'business', limit: '30',
    })

    if (dir === 'rtl') {
      expect(Array.from(form.querySelectorAll('[role]'), element => [
        element.getAttribute('role'),
        element.getAttribute('aria-label'),
        element.getAttribute('aria-checked') ?? element.getAttribute('aria-valuenow'),
      ])).toMatchSnapshot()
    }
  } finally {
    root.unmount()
    host.remove()
  }
})
