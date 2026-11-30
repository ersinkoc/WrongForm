import axe from 'axe-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { AlertDialog, Button, Card, Combobox, Dialog, Field, Popover, Tooltip, themeAttributes } from '../index.js'
import '../tokens.css'

function Overlays({ dir, onConfirm }: { dir: 'ltr' | 'rtl'; onConfirm(): void }) {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null)
  const portal = portalContainer === null ? {} : { portalContainer }
  return (
    <main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
      <Card>
        <Dialog.Root>
          <Dialog.Trigger asChild><Button>Edit profile</Button></Dialog.Trigger>
          <Dialog.Content {...portal}>
            <Dialog.Title>Profile</Dialog.Title>
            <Dialog.Description>Choose a delivery city.</Dialog.Description>
            <Field label="City">
              {field => <Combobox {...field} listLabel="Cities" emptyMessage="No matching cities" options={[{ value: 'ank', label: 'Ankara' }]} />}
            </Field>
            <Dialog.Close asChild><Button>Close profile</Button></Dialog.Close>
          </Dialog.Content>
        </Dialog.Root>
        <AlertDialog.Root>
          <AlertDialog.Trigger asChild><Button>Remove draft</Button></AlertDialog.Trigger>
          <AlertDialog.Content {...portal}>
            <AlertDialog.Title>Remove this draft?</AlertDialog.Title>
            <AlertDialog.Description>The draft will be removed.</AlertDialog.Description>
            <AlertDialog.Cancel asChild><Button variant="secondary">Cancel</Button></AlertDialog.Cancel>
            <AlertDialog.Action asChild><Button variant="danger" onClick={onConfirm}>Confirm removal</Button></AlertDialog.Action>
          </AlertDialog.Content>
        </AlertDialog.Root>
        <Popover.Root>
          <Popover.Trigger asChild><Button>Quick settings</Button></Popover.Trigger>
          <Popover.Content aria-label="Profile settings" {...portal}>
            <Popover.Close asChild><Button>Close settings</Button></Popover.Close>
          </Popover.Content>
        </Popover.Root>
        <Tooltip.Provider delayDuration={0}>
          <Tooltip.Root>
            <Tooltip.Trigger asChild><Button>Delivery help</Button></Tooltip.Trigger>
            <Tooltip.Content {...portal}>Delivery is available in selected cities.</Tooltip.Content>
          </Tooltip.Root>
        </Tooltip.Provider>
      </Card>
      <div data-testid="overlay-destination" ref={setPortalContainer} />
    </main>
  )
}

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test.each(['ltr', 'rtl'] as const)('manages keyboard focus, Escape and accessible overlays in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onConfirm = vi.fn()
  try {
    flushSync(() => root.render(<Overlays dir={dir} onConfirm={onConfirm} />))
    const edit = page.getByRole('button', { name: 'Edit profile' })
    await userEvent.tab()
    await expect.element(edit).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const dialog = page.getByRole('dialog', { name: 'Profile' })
    const city = page.getByRole('combobox', { name: 'City' })
    await expect.element(dialog).toHaveAccessibleDescription('Choose a delivery city.')
    await expect.element(city).toHaveFocus()
    expect(page.getByTestId('overlay-destination').element().contains(dialog.element())).toBe(true)
    expect(getComputedStyle(dialog.element()).colorScheme).toBe(dir === 'rtl' ? 'dark' : 'light')
    expect((await axe.run(dialog.element(), { runOnly: tags })).violations).toEqual([])
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('listbox', { name: 'Cities' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(city).toHaveAttribute('aria-expanded', 'false')
    await expect.element(dialog).toBeVisible()
    await city.click()
    await page.getByRole('option', { name: 'Ankara' }).click()
    await expect.element(city).toHaveValue('Ankara')
    await userEvent.tab()
    await expect.element(page.getByRole('button', { name: 'Close profile' })).toHaveFocus()
    await userEvent.tab()
    await expect.element(city).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(edit).toHaveFocus()

    const remove = page.getByRole('button', { name: 'Remove draft' })
    await userEvent.tab()
    await expect.element(remove).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const alert = page.getByRole('alertdialog', { name: 'Remove this draft?' })
    await expect.element(page.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await expect.element(alert).toHaveAccessibleDescription('The draft will be removed.')
    expect((await axe.run(alert.element(), { runOnly: tags })).violations).toEqual([])
    if (dir === 'rtl') {
      expect({
        direction: getComputedStyle(alert.element()).direction,
        role: alert.element().getAttribute('role'),
        title: alert.element().querySelector('h2')?.textContent,
        actions: Array.from(alert.element().querySelectorAll('button'), button => button.textContent),
      }).toMatchSnapshot()
    }
    await userEvent.keyboard('{Escape}')
    await expect.element(remove).toHaveFocus()
    expect(onConfirm).not.toHaveBeenCalled()
    await remove.click()
    await page.getByRole('button', { name: 'Confirm removal' }).click()
    await expect.element(remove).toHaveFocus()
    expect(onConfirm).toHaveBeenCalledOnce()

    const settings = page.getByRole('button', { name: 'Quick settings' })
    await userEvent.tab()
    await expect.element(settings).toHaveFocus()
    await userEvent.keyboard(' ')
    const popover = page.getByRole('dialog', { name: 'Profile settings' })
    await expect.element(popover).toBeVisible()
    expect((await axe.run(popover.element(), { runOnly: tags })).violations).toEqual([])
    await userEvent.keyboard('{Escape}')
    await expect.element(settings).toHaveFocus()

    const help = page.getByRole('button', { name: 'Delivery help' })
    await userEvent.tab()
    await expect.element(help).toHaveFocus()
    const tooltip = page.getByRole('tooltip')
    await expect.element(tooltip).toHaveTextContent('Delivery is available in selected cities.')
    await expect.element(help).toHaveAccessibleDescription('Delivery is available in selected cities.')
    expect((await axe.run(help.element(), { runOnly: tags })).violations).toEqual([])
    await userEvent.keyboard('{Escape}')
    await expect.element(tooltip).not.toBeInTheDocument()
    await expect.element(help).toHaveFocus()
  } finally {
    root.unmount()
    host.remove()
  }
})
