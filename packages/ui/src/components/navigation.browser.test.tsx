import axe from 'axe-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Accordion, Button, Card, ContextMenu, DirectionProvider, DropdownMenu, Tabs, themeAttributes } from '../index.js'
import '../tokens.css'

function Navigation({ dir, onDownload, onCopy }: { dir: 'ltr' | 'rtl'; onDownload(): void; onCopy(): void }) {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null)
  const [pinned, setPinned] = useState(false)
  const portal = portalContainer ? { portalContainer } : {}
  return (
    <main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
      <DirectionProvider dir={dir}>
        <Card>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button>Actions</Button></DropdownMenu.Trigger>
            <DropdownMenu.Content {...portal}>
              <DropdownMenu.Item>Rename</DropdownMenu.Item>
              <DropdownMenu.Item disabled>Archive</DropdownMenu.Item>
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger>More actions</DropdownMenu.SubTrigger>
                <DropdownMenu.SubContent aria-label="More actions" {...portal}>
                  <DropdownMenu.Item onSelect={onDownload}>Download</DropdownMenu.Item>
                </DropdownMenu.SubContent>
              </DropdownMenu.Sub>
              <DropdownMenu.Separator />
              <DropdownMenu.CheckboxItem checked={pinned} onCheckedChange={setPinned}>Pinned</DropdownMenu.CheckboxItem>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          <ContextMenu.Root>
            <ContextMenu.Trigger asChild><Button variant="secondary">Document</Button></ContextMenu.Trigger>
            <ContextMenu.Content aria-label="Document actions" {...portal}>
              <ContextMenu.Item onSelect={onCopy}>Copy link</ContextMenu.Item>
              <ContextMenu.Item disabled>Delete</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Root>
          <Tabs.Root defaultValue="summary">
            <Tabs.List aria-label="Document views">
              <Tabs.Trigger value="summary">Summary</Tabs.Trigger>
              <Tabs.Trigger value="history" disabled>History</Tabs.Trigger>
              <Tabs.Trigger value="configuration">Configuration</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="summary">Latest form activity.</Tabs.Content>
            <Tabs.Content value="configuration">Edit form options.</Tabs.Content>
          </Tabs.Root>
          <Accordion.Root type="single" collapsible defaultValue="details" orientation="horizontal">
            <Accordion.Item value="details">
              <Accordion.Header><Accordion.Trigger>Details</Accordion.Trigger></Accordion.Header>
              <Accordion.Content>The form is published.</Accordion.Content>
            </Accordion.Item>
            <Accordion.Item value="archive" disabled>
              <Accordion.Header><Accordion.Trigger>Archived details</Accordion.Trigger></Accordion.Header>
              <Accordion.Content>Hidden.</Accordion.Content>
            </Accordion.Item>
            <Accordion.Item value="notes">
              <Accordion.Header><Accordion.Trigger>Notes</Accordion.Trigger></Accordion.Header>
              <Accordion.Content>The form has no notes.</Accordion.Content>
            </Accordion.Item>
          </Accordion.Root>
        </Card>
        <div ref={setPortalContainer} />
      </DirectionProvider>
    </main>
  )
}

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test.each(['ltr', 'rtl'] as const)('operates menus, tabs and accordion panels in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onDownload = vi.fn()
  const onCopy = vi.fn()
  try {
    flushSync(() => root.render(<Navigation dir={dir} onDownload={onDownload} onCopy={onCopy} />))
    const arrow = dir === 'rtl' ? '{ArrowLeft}' : '{ArrowRight}'
    const actions = page.getByRole('button', { name: 'Actions' })
    const main = page.getByRole('main').element()
    expect((await axe.run(main, { runOnly: tags })).violations).toEqual([])
    await userEvent.tab()
    await expect.element(actions).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const menu = page.getByRole('menu', { name: 'Actions' })
    await expect.element(page.getByRole('menuitem', { name: 'Rename' })).toHaveFocus()
    await expect.element(page.getByRole('menuitem', { name: 'Archive' })).toHaveAttribute('aria-disabled', 'true')
    expect((await axe.run(menu.element(), { runOnly: tags })).violations).toEqual([])
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('menuitem', { name: 'More actions' })).toHaveFocus()
    await userEvent.keyboard(arrow)
    const download = page.getByRole('menuitem', { name: 'Download' })
    await expect.element(download).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(actions).toHaveFocus()
    expect(onDownload).toHaveBeenCalledOnce()

    await userEvent.keyboard('{Enter}{End}')
    const pinned = page.getByRole('menuitemcheckbox', { name: 'Pinned' })
    await expect.element(pinned).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(actions).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(pinned).toBeChecked()
    await userEvent.keyboard('{Escape}')

    const documentArea = page.getByRole('button', { name: 'Document' })
    await userEvent.tab()
    await expect.element(documentArea).toHaveFocus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    const context = page.getByRole('menu', { name: 'Document actions' })
    await expect.element(context).toBeVisible()
    expect((await axe.run(context.element(), { runOnly: tags })).violations).toEqual([])
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onCopy).toHaveBeenCalledOnce()
    await documentArea.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy link' }).click()
    expect(onCopy).toHaveBeenCalledTimes(2)

    await page.getByRole('tab', { name: 'Summary' }).click()
    await userEvent.keyboard(arrow)
    const config = page.getByRole('tab', { name: 'Configuration' })
    await expect.element(config).toHaveAttribute('aria-selected', 'true')
    await expect.element(config).toHaveFocus()
    const configPanel = page.getByRole('tabpanel', { name: 'Configuration' })
    await expect.element(configPanel).toHaveTextContent('Edit form options.')
    expect(config.element().getAttribute('aria-controls')).toBe(configPanel.element().id)

    const details = page.getByRole('button', { name: 'Details', exact: true })
    await details.click()
    await userEvent.keyboard(arrow)
    const notes = page.getByRole('button', { name: 'Notes' })
    await expect.element(notes).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const notesPanel = page.getByRole('region', { name: 'Notes' })
    await expect.element(notesPanel).toHaveTextContent('The form has no notes.')
    expect(notes.element().getAttribute('aria-controls')).toBe(notesPanel.element().id)
    await expect.element(details).toHaveAttribute('aria-expanded', 'false')
    if (dir === 'rtl') expect({
      dir: getComputedStyle(main).direction,
      tabs: page.getByRole('tab').elements().map(tab => [tab.textContent, tab.getAttribute('aria-selected')]),
      panel: configPanel.element().textContent,
      accordion: notesPanel.element().textContent,
    }).toMatchSnapshot()
  } finally {
    root.unmount()
    host.remove()
  }
})
