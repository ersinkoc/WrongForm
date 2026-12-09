import axe from 'axe-core'
import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Button, EmptyState, Table, themeAttributes } from '../index.js'
import type { TableColumn } from '../index.js'
import '../tokens.css'

const records = Array.from({ length: 10_000 }, (_, index) => ({ id: index + 1, title: `Form ${index + 1}` }))
type RecordRow = (typeof records)[number]

const columns: readonly TableColumn<RecordRow>[] = [
  { id: 'title', header: 'Title', cell: row => row.title, rowHeader: true, width: '60%' },
  { id: 'action', header: 'Action', cell: row => <Button variant="secondary" aria-label={`Open form ${row.id}`}>Open</Button> },
]
const getRowKey = (row: RecordRow) => row.id
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test.each(['ltr', 'rtl'] as const)('virtualizes 10,000 rows and retains keyboard focus in %s', async dir => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(
      <StrictMode><main dir={dir} {...themeAttributes({ mode: dir === 'rtl' ? 'dark' : 'light' })}>
        <Table label="Published forms" rows={records} columns={columns} getRowKey={getRowKey} virtual={{ height: 284, rowHeight: 58, overscan: 2 }} />
      </main></StrictMode>,
    ))
    const viewport = page.getByRole('region', { name: 'Published forms' })
    const table = page.getByRole('table', { name: 'Published forms' })
    const first = page.getByRole('button', { name: 'Open form 1', exact: true })
    await expect.element(first).toBeVisible()
    await expect.element(table).toHaveAttribute('aria-rowcount', '10001')
    const header = page.getByRole('columnheader', { name: 'Title' }).element()
    expect(header.getAttribute('scope')).toBe('col')
    const firstHeader = page.getByRole('rowheader', { name: 'Form 1', exact: true }).element()
    expect(firstHeader.closest('tr')?.getAttribute('aria-rowindex')).toBe('2')
    expect(firstHeader.getBoundingClientRect().height).toBe(58)
    expect(table.element().querySelectorAll('tbody tr:not([aria-hidden])').length).toBeLessThan(16)
    expect((await axe.run(viewport.element(), { runOnly: tags })).violations).toEqual([])

    await userEvent.tab()
    await expect.element(viewport).toHaveFocus()
    const container = viewport.element()
    const keyboardScroll = new Promise<void>(resolve => container.addEventListener('scrollend', () => resolve(), { once: true }))
    await userEvent.keyboard('{PageDown}')
    await keyboardScroll
    expect(container.scrollTop).toBeGreaterThan(0)
    container.scrollTo({ top: 0, behavior: 'instant' })
    await expect.element(first).toBeVisible()
    await userEvent.tab()
    await expect.element(first).toHaveFocus()
    const initialHeaderPosition = header.getBoundingClientRect().top
    container.scrollTo({ top: 398 * 58, behavior: 'instant' })
    const distant = page.getByRole('rowheader', { name: 'Form 401', exact: true })
    const distantAction = page.getByRole('button', { name: 'Open form 401', exact: true })
    await expect.element(distant).toBeInTheDocument()
    await expect.element(first).toHaveFocus()
    expect(distant.element().closest('tr')?.getAttribute('aria-rowindex')).toBe('402')
    expect(header.getBoundingClientRect().top).toBeCloseTo(initialHeaderPosition, 0)
    expect(table.element().querySelectorAll('tbody tr:not([aria-hidden])').length).toBeLessThan(16)
    await expect.element(distantAction).toBeVisible()
    await distantAction.click()
    await expect.element(first).not.toBeInTheDocument()
    if (dir === 'rtl') expect({
      direction: getComputedStyle(container).direction,
      total: table.element().getAttribute('aria-rowcount'),
      columns: page.getByRole('columnheader').elements().map(column => [column.textContent, column.getAttribute('scope')]),
      row: [distant.element().textContent, distant.element().closest('tr')?.getAttribute('aria-rowindex')],
    }).toMatchSnapshot()
  } finally {
    root.unmount()
    host.remove()
  }
})

test('renders a small table without spacers and an empty state without data rows', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Table label="Recent forms" rows={records.slice(0, 3)} columns={columns} getRowKey={getRowKey} />))
    expect(page.getByRole('rowheader').elements().map(header => header.textContent)).toEqual(['Form 1', 'Form 2', 'Form 3'])
    expect(host.querySelectorAll('tbody [aria-hidden]').length).toBe(0)
    flushSync(() => root.render(<Table label="Recent forms" rows={[]} columns={columns} getRowKey={getRowKey} empty={<EmptyState title="No forms" />} />))
    await expect.element(page.getByRole('heading', { name: 'No forms' })).toBeVisible()
    expect(page.getByRole('rowheader').elements()).toHaveLength(0)
  } finally {
    root.unmount()
    host.remove()
  }
})
