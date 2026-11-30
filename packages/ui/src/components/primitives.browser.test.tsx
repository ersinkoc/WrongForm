import axe from 'axe-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, Skeleton, Textarea, themeAttributes } from '../index.js'
import '../tokens.css'

function Sample({ mode, dir, onSave }: { mode: 'light' | 'dark'; dir: 'ltr' | 'rtl'; onSave(): void }) {
  const [hasError, setError] = useState(true)
  return (
    <main dir={dir} {...themeAttributes({ mode })}>
      <Card>
        <Button onClick={onSave}>Save</Button>
        <IconButton label="Clear validation" onClick={() => setError(false)}>×</IconButton>
        <Button disabled variant="secondary">Previous</Button>
        <Field id="email" label="Email" description="Use your work address." error={hasError ? 'Email is required.' : undefined} required>
          {control => <Input {...control} type="email" />}
        </Field>
        <Field id="notes" label="Notes">{control => <Textarea {...control} />}</Field>
        <Badge tone="success">Published</Badge>
        <Skeleton data-testid="loading-decoration" />
        <EmptyState title="No submissions" description="Submitted forms appear here." action={<Button variant="ghost">Return to forms</Button>} />
      </Card>
    </main>
  )
}

test.each([
  { mode: 'light', dir: 'ltr' },
  { mode: 'dark', dir: 'rtl' },
] as const)('renders accessible controls and keyboard interactions in $mode $dir', async ({ mode, dir }) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onSave = vi.fn()
  try {
    flushSync(() => root.render(<Sample mode={mode} dir={dir} onSave={onSave} />))
    const save = page.getByRole('button', { name: 'Save' })
    const clear = page.getByRole('button', { name: 'Clear validation' })
    const email = page.getByRole('textbox', { name: 'Email' })
    const notes = page.getByRole('textbox', { name: 'Notes' })
    const main = page.getByRole('main').element()
    expect(getComputedStyle(save.element()).display).toBe('inline-flex')
    expect(getComputedStyle(main).direction).toBe(dir)
    expect(getComputedStyle(main).colorScheme).toBe(mode)
    await expect.element(email).toBeRequired()
    await expect.element(email).toBeInvalid()
    await expect.element(email).toHaveAccessibleDescription('Use your work address. Email is required.')
    await expect.element(page.getByTestId('loading-decoration')).toHaveAttribute('aria-hidden', 'true')
    const audit = await axe.run(main, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
    expect(audit.violations).toEqual([])

    if (dir === 'rtl') {
      expect(Array.from(main.querySelectorAll('label, [aria-describedby], [aria-label], [role=alert], h2'), node => ({
        tag: node.tagName.toLowerCase(),
        text: node.getAttribute('aria-label') ?? node.textContent,
        id: node.getAttribute('id'),
        for: node.getAttribute('for'),
        describedBy: node.getAttribute('aria-describedby'),
      }))).toMatchSnapshot()
    }

    await userEvent.tab()
    await expect.element(save).toHaveFocus()
    expect(getComputedStyle(save.element()).outlineWidth).toBe('2px')
    await userEvent.keyboard('{Enter}')
    expect(onSave).toHaveBeenCalledOnce()
    await userEvent.tab()
    await expect.element(clear).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(email).toHaveAccessibleDescription('Use your work address.')
    await expect.element(email).not.toHaveAttribute('aria-invalid')
    await userEvent.tab()
    await expect.element(email).toHaveFocus()
    await userEvent.tab()
    await expect.element(notes).toHaveFocus()
  } finally {
    root.unmount()
    host.remove()
  }
})
