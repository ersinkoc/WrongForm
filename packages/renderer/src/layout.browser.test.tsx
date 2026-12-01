import axe from 'axe-core'
import { Input } from '@wrongform/ui'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldShell, Grid } from './index.js'
import type { GridItem } from './index.js'

const fields = [
  { id: 'name', label: 'Name', layout: { span: 6 } },
  { id: 'email', label: 'Email', layout: { start: 8, span: 4 } },
  { id: 'summary', label: 'Summary', layout: { start: 5, span: 6 } },
  { id: 'country', label: 'Country', layout: { span: 2, newRow: true } },
  { id: 'project', label: 'Project', layout: { start: 12, span: 4 } },
] as const

function Example({ width, dir, includeName = true, showError = true }: {
  readonly width: number
  readonly dir: 'ltr' | 'rtl'
  readonly includeName?: boolean
  readonly showError?: boolean
}) {
  const items: GridItem[] = fields.filter(field => includeName || field.id !== 'name').map(({ id, layout, label }) => ({
    id, layout, content: <FieldShell label={label} {...(id === 'email' && {
      required: true,
      description: 'Use your work address.',
      help: 'We only use it for this request.',
      ...(showError && { errors: ['Enter an email address.'] }),
    })}>
      {({ ids, ...control }) => <Input {...control} aria-labelledby={ids.label} />}
    </FieldShell>,
  }))
  return <main dir={dir} style={{ inlineSize: width, background: 'var(--wf-color-surface)' }}>
    <Grid items={items} />
  </main>
}

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return {
    render: (props: Parameters<typeof Example>[0]) => flushSync(() => root.render(<Example {...props} />)),
    dispose() { root.unmount(); host.remove() },
  }
}

function cell(label: string): Element {
  const input = page.getByRole('textbox', { name: label }).element()
  const container = input.parentElement?.parentElement
  if (!container) throw new Error('Expected the field to be in a grid cell')
  return container
}

test('places wide fields in 12 logical columns and stacks in a narrow canvas', () => {
  const view = mount()
  try {
    view.render({ width: 764, dir: 'ltr' })
    const name = cell('Name')
    const email = cell('Email')
    const cells = [name, email, cell('Summary'), cell('Country'), cell('Project')]
    expect(cells.map(element => {
      const style = getComputedStyle(element)
      return [style.gridRowStart, style.gridColumnStart, style.gridColumnEnd]
    })).toEqual([['1', '1', 'span 6'], ['1', '8', 'span 4'], ['2', '5', 'span 6'], ['3', '1', 'span 2'], ['3', '9', 'span 4']])
    expect(name.getBoundingClientRect().left).toBeLessThan(email.getBoundingClientRect().left)
    view.render({ width: 764, dir: 'rtl' })
    expect(name.getBoundingClientRect().left).toBeGreaterThan(email.getBoundingClientRect().left)
    expect(cells.map(element => {
      const { direction, gridRowStart, gridColumnStart } = getComputedStyle(element)
      return `${direction}:${gridRowStart}/${gridColumnStart}`
    }).join(' ')).toMatchInlineSnapshot(`"rtl:1/1 rtl:1/8 rtl:2/5 rtl:3/1 rtl:3/9"`)
    view.render({ width: 329, dir: 'rtl' })
    const boxes = cells.map(element => element.getBoundingClientRect())
    expect(boxes.map(box => box.width)).toEqual([329, 329, 329, 329, 329])
    expect(boxes.map(box => box.top)).toEqual(boxes.map(box => box.top).toSorted((a, b) => a - b))
    expect(new Set(boxes.map(box => box.top)).size).toBe(cells.length)
  } finally { view.dispose() }
})

test('keeps focus and descriptions when another node disappears', async () => {
  const view = mount()
  try {
    view.render({ width: 329, dir: 'rtl' })
    const email = page.getByRole('textbox', { name: 'Email' })
    const input = email.element()
    await expect.element(email).toBeRequired()
    await expect.element(email).toBeInvalid()
    await expect.element(email).toHaveAccessibleDescription('Use your work address. We only use it for this request. Enter an email address.')
    await userEvent.tab()
    await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await userEvent.tab()
    await expect.element(email).toHaveFocus()
    view.render({ width: 329, dir: 'rtl', includeName: false, showError: false })
    expect(email.element()).toBe(input)
    await expect.element(email).toHaveFocus()
    await expect.element(email).not.toHaveAttribute('aria-invalid')
    await expect.element(email).toHaveAccessibleDescription('Use your work address. We only use it for this request.')
    await userEvent.tab()
    await expect.element(page.getByRole('textbox', { name: 'Summary' })).toHaveFocus()
    const audit = await axe.run(page.getByRole('main').element(), {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })
    expect(audit.violations).toEqual([])
  } finally { view.dispose() }
})
