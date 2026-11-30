import axe from 'axe-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Button, Card, Combobox, Field, themeAttributes } from '../index.js'
import '../tokens.css'

const cities = [
  { value: 'ank', label: 'Ankara' },
  { value: 'izz', label: 'İzmir North', disabled: true },
  { value: 'izm', label: 'İzmir' },
]

test.each(['ltr', 'rtl'] as const)('keeps combobox focus and form values in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onValueChange = vi.fn()
  try {
    flushSync(() => root.render(
      <main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
        <Card><form aria-label="Delivery">
          <Field label="City" description="Choose the delivery city." required>
            {field => <Combobox {...field} name="city" locale="tr" listLabel="Cities" emptyMessage="No matching cities" options={cities} onValueChange={onValueChange} />}
          </Field>
          <Button type="reset">Reset</Button>
        </form></Card>
      </main>,
    ))
    const form = host.querySelector('form')
    if (!form) throw new Error('Form did not mount')
    const box = page.getByRole('combobox', { name: 'City' })
    const list = page.getByRole('listbox', { name: 'Cities' })
    const city = page.getByRole('option', { name: 'İzmir', exact: true })
    const disabledOption = page.getByRole('option', { name: 'İzmir North' })
    await expect.element(box).toHaveAccessibleDescription('Choose the delivery city.')
    await expect.element(box).toBeRequired()
    expect(form.checkValidity()).toBe(false)

    await userEvent.tab()
    await expect.element(box).toHaveFocus()
    await userEvent.keyboard('iz')
    await expect.element(list).toBeVisible()
    await expect.element(disabledOption).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByRole('option', { name: 'Ankara' }).elements()).toHaveLength(0)
    expect(form.checkValidity()).toBe(false)
    expect(new FormData(form).get('city')).toBe('')
    expect((await axe.run(form, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations).toEqual([])

    await userEvent.keyboard('{ArrowDown}')
    await expect.element(box).toHaveFocus()
    await expect.element(city).toHaveAttribute('aria-selected', 'true')
    await expect.element(box).toHaveAttribute('aria-activedescendant', city.element().id)
    if (dir === 'rtl') {
      expect(Array.from(list.element().children, option => [
        option.getAttribute('role'), option.textContent, option.getAttribute('aria-selected'), option.getAttribute('aria-disabled'),
      ])).toMatchSnapshot()
    }
    await userEvent.keyboard('{Enter}')
    await expect.element(box).toHaveValue('İzmir')
    await expect.element(box).toHaveAttribute('aria-expanded', 'false')
    expect(onValueChange).toHaveBeenLastCalledWith('izm')
    expect(form.checkValidity()).toBe(true)
    expect(new FormData(form).get('city')).toBe('izm')

    await box.fill('zzz')
    await expect.element(page.getByRole('status')).toHaveTextContent('No matching cities')
    await userEvent.keyboard('{Escape}')
    await expect.element(box).toHaveValue('İzmir')
    await expect.element(box).toHaveFocus()
    await box.click()
    await disabledOption.click({ force: true })
    await expect.element(list).toBeVisible()
    expect(onValueChange).toHaveBeenCalledTimes(1)
    await page.getByRole('option', { name: 'Ankara' }).click()
    await expect.element(box).toHaveValue('Ankara')
    expect(onValueChange).toHaveBeenLastCalledWith('ank')

    await box.fill('draft')
    await userEvent.tab()
    await expect.element(box).toHaveValue('Ankara')
    await userEvent.keyboard('{Enter}')
    await expect.element(box).toHaveValue('')
    expect(form.checkValidity()).toBe(false)
    expect(new FormData(form).get('city')).toBe('')
  } finally {
    root.unmount()
    host.remove()
  }
})
