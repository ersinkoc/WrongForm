import axe from 'axe-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Button, Card, ChevronEndIcon, CloseIcon, DirectionProvider, IconButton, InfoIcon, Toast, themeAttributes } from '../index.js'
import '../tokens.css'

function Notices({ dir, onUndo }: { dir: 'ltr' | 'rtl'; onUndo(): void }) {
  const [open, setOpen] = useState(false)
  return (
    <main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
      <DirectionProvider dir={dir}>
        <Card>
          <InfoIcon title="Information" />
          <ChevronEndIcon title="Continue" />
          <Toast.Provider duration={30_000} swipeDirection={dir === 'rtl' ? 'left' : 'right'}>
            <Button onClick={() => setOpen(true)}>Save changes</Button>
            <Toast.Root open={open} onOpenChange={setOpen} tone="success">
              <Toast.Title>Changes saved</Toast.Title>
              <Toast.Description>Your form settings are up to date.</Toast.Description>
              <Toast.Action asChild altText="Undo the latest save">
                <Button variant="secondary" onClick={onUndo}>Undo</Button>
              </Toast.Action>
              <Toast.Close asChild><IconButton label="Dismiss notification"><CloseIcon /></IconButton></Toast.Close>
            </Toast.Root>
            <Toast.Viewport label="Notifications ({hotkey})" data-testid="notification-list" />
          </Toast.Provider>
        </Card>
      </DirectionProvider>
    </main>
  )
}

test.each(['ltr', 'rtl'] as const)('announces and operates a toast and SVG icons in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const undo = vi.fn()
  try {
    flushSync(() => root.render(<Notices dir={dir} onUndo={undo} />))
    const info = page.getByRole('img', { name: 'Information' })
    const next = page.getByRole('img', { name: 'Continue' })
    await expect.element(info).toBeVisible()
    expect(next.element().querySelector('path')?.getAttribute('d')).toBe(dir === 'rtl' ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6')
    const save = page.getByRole('button', { name: 'Save changes' })
    await save.click()
    const list = page.getByTestId('notification-list')
    const region = page.getByRole('region', { name: 'Notifications (F8)' })
    const toast = page.getByRole('listitem')
    await expect.element(toast).toBeVisible()
    expect(toast.element().textContent).toContain('Changes saved')
    await vi.waitFor(() => expect(page.getByRole('status').element().textContent).toContain('Undo the latest save'))
    expect(getComputedStyle(toast.element()).direction).toBe(dir)
    expect((await axe.run(region.element(), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations).toEqual([])
    const dismiss = page.getByRole('button', { name: 'Dismiss notification' })
    expect(dismiss.element().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    if (dir === 'rtl') expect({
      direction: getComputedStyle(toast.element()).direction,
      name: region.element().getAttribute('aria-label'),
      announcement: page.getByRole('status').element().textContent,
      swipe: toast.element().getAttribute('data-swipe-direction'),
    }).toMatchSnapshot()
    await userEvent.keyboard('{F8}')
    await expect.element(list).toHaveFocus()
    await userEvent.tab()
    await expect.element(toast).toHaveFocus()
    await userEvent.tab()
    await expect.element(page.getByRole('button', { name: 'Undo' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(undo).toHaveBeenCalledOnce()
    await expect.element(toast).not.toBeInTheDocument()

    await save.click()
    await dismiss.click()
    await expect.element(toast).not.toBeInTheDocument()
  } finally {
    root.unmount()
    host.remove()
  }
})
