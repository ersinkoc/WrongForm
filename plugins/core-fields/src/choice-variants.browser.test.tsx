import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { CheckboxesControl, RadioControl, SelectControl } from './choice-controls.js'
import { checkboxesField } from './types/checkboxes.js'
import { radioField } from './types/radio.js'
import { selectField } from './types/select.js'

const seaName = 'Sea side with a rather long name'
const options = [
  { value: 'sea', label: { en: seaName, tr: 'Deniz' }, image: 'fil_sea', alt: { en: 'Waves at sunset', tr: 'Gün batımında dalgalar' } },
  { value: 'hill', label: { en: 'Hills' }, image: 'fil_hill', alt: { en: 'Green hills' } },
  { value: 'town', label: { en: 'Town' }, image: 'fil_missing', alt: { en: 'Narrow street' } },
]
const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }

async function picture() {
  const canvas = document.createElement('canvas')
  canvas.width = 80
  canvas.height = 40
  canvas.getContext('2d')?.fillRect(0, 0, 80, 40)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('No picture')) }))
}

function common(name: string, loadMedia: NonNullable<FieldRendererProps<unknown, unknown>['loadMedia']>) {
  return {
    state, mode: 'fill' as const, locale: 'en', t: (key: string) => key, onBlur() {}, loadMedia,
    ids: { input: name, label: `${name}-label`, description: `${name}-help`, error: `${name}-error` },
    node: { id: 'nd_01' as const, kind: 'field' as const, type: `core-fields/${name}` as const, typeVersion: 1, props: {}, layout: { span: 12 as const }, key: name },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  }
}

function Sample({ variant, load }: { readonly variant: 'default' | 'buttons' | 'images' | 'dropdown'; readonly load: Parameters<typeof common>[1] }) {
  const [one, setOne] = useState<string | null>(null)
  const [many, setMany] = useState<string[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  return <main style={{ containerType: 'inline-size' }}>
    <p id="radio-label">One</p>
    <RadioControl {...common('radio', load)} props={radioField.propsSchema.parse({ options, variant })} value={one} onChange={setOne} />
    <p id="checkboxes-label">Many</p>
    <CheckboxesControl {...common('checkboxes', load)} props={checkboxesField.propsSchema.parse({ options, variant, maxSelected: 2 })} value={many} onChange={setMany} />
    <p id="select-label">Pick</p>
    <SelectControl {...common('select', load)} props={selectField.propsSchema.parse({ options, variant: variant === 'dropdown' ? 'default' : variant })}
      value={pick} onChange={setPick} />
    <output data-testid="answers">{JSON.stringify([one, many, pick])}</output>
  </main>
}

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return { host, render: (content: React.ReactNode) => flushSync(() => root.render(content)), close() { root.unmount(); host.remove() } }
}

const answers = JSON.stringify(['hill', ['sea', 'hill'], 'town'])

test.each(['buttons', 'images'] as const)('answers by keyboard and pointer and fits every screen as %s', async variant => {
  const blob = await picture()
  const load = vi.fn((id: string) => id === 'fil_missing' ? Promise.reject(new Error('Gone')) : Promise.resolve(blob))
  const view = mount()
  try {
    for (const [width, height] of [[1280, 800], [768, 1024], [390, 844], [320, 640]] as const) {
      await page.viewport(width, height)
      view.render(<Sample key={width} variant={variant} load={load} />)
      const one = page.getByRole('radiogroup', { name: 'One' })
      const many = page.getByRole('group', { name: 'Many' })
      const name = (label: string, alt: string) => variant === 'images' ? `${alt} ${label}` : label
      const hills = one.getByRole('radio', { name: name('Hills', 'Green hills') })
      await userEvent.click(one.getByRole('radio').first())
      await userEvent.keyboard('{ArrowRight}')
      await userEvent.keyboard(' ')
      await expect.element(hills).toHaveFocus()
      await expect.element(hills).toHaveAttribute('aria-checked', 'true')
      await userEvent.tab()
      await expect.element(many.getByRole('checkbox').first()).toHaveFocus()
      await userEvent.keyboard(' ')
      await many.getByText('Hills', { exact: true }).click()
      await expect.element(many.getByRole('checkbox', { name: name('Town', 'Narrow street') })).toBeDisabled()
      await page.getByRole('radiogroup', { name: 'Pick' }).getByText('Town', { exact: true }).click()
      await expect.element(page.getByTestId('answers')).toHaveTextContent(answers)
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width)
      for (const label of view.host.querySelectorAll('label')) {
        const box = label.getBoundingClientRect()
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(label.scrollWidth).toBeLessThanOrEqual(Math.ceil(box.width))
      }
      if (variant === 'images') {
        await expect.element(one.getByRole('img', { name: 'Waves at sunset' })).toHaveAttribute('data-preview-width', '80')
        await expect.element(one.getByText('Narrow street')).toBeVisible()
      } else expect(load).not.toHaveBeenCalled()
    }
  } finally { view.close() }
})

test('keeps answers when the look changes and offers both choices as dropdowns', async () => {
  await page.viewport(390, 844)
  const load = () => Promise.reject(new Error('Unused'))
  const view = mount()
  try {
    view.render(<Sample variant="default" load={load} />)
    await page.getByRole('radio', { name: 'Hills' }).first().click()
    await page.getByRole('checkbox', { name: seaName }).click()
    view.render(<Sample variant="dropdown" load={load} />)
    const one = page.getByRole('combobox', { name: 'One' })
    const many = page.getByRole('button', { name: 'Many' })
    await expect.element(one).toHaveTextContent('Hills')
    await expect.element(one).toHaveAttribute('aria-expanded', 'false')
    one.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('option', { name: 'Hills' })).toHaveAttribute('aria-selected', 'true')
    await expect.element(page.getByRole('option', { name: 'Hills' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: 'Town' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(one).toHaveFocus()
    many.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('menuitemcheckbox', { name: seaName })).toHaveAttribute('aria-checked', 'true')
    expect(many.element().getAttribute('aria-expanded')).toBe('true')
    await expect.element(page.getByRole('menuitemcheckbox', { name: seaName })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('menuitemcheckbox', { name: 'Hills' })).toHaveFocus()
    await userEvent.keyboard('{Enter}{Escape}')
    await expect.element(many).toHaveAttribute('aria-expanded', 'false')
    await expect.element(page.getByTestId('answers')).toHaveTextContent(JSON.stringify(['town', ['sea', 'hill'], null]))
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { view.close() }
})
