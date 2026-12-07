import { page, userEvent } from 'vitest/browser'
import type { BuilderContext, WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'
import { createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import register from './index.js'

const components = new Map<string, Parameters<BuilderContext['workflowSteps']['register']>[0]['component']>()
const unavailable = () => expect.unreachable('Inspector registration must only use workflow steps')
const registry: Pick<BuilderContext, 'workflowSteps'> = { workflowSteps: {
  register({ name, component }) { components.set(name, component) },
} }
const builder = new Proxy(registry, {
  get(target, key) { return key === 'workflowSteps' ? target.workflowSteps : unavailable() },
}) as BuilderContext
register(builder)

test('registers settings for all built-in workflow steps', () => {
  expect([...components.keys()].sort()).toEqual(['ai-classify', 'approval', 'assign', 'condition', 'generate-document', 'join',
    'notify', 'parallel', 'review', 'set-status', 'set-tags', 'set-values', 'task', 'wait', 'webhook'])
})

test('uses labelled Radix controls to select branches and change the join mode', async () => {
  const component = components.get('join')
  if (!component) return expect.unreachable()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Fixture() {
    const [config, onChange] = useState<WorkflowInspectorProps['config']>({ mode: 'all', branches: ['st_finance'] })
    const props = { config, onChange, locale: 'en', fields: [], steps: [
      { value: 'st_finance', label: 'Finance' }, { value: 'st_warehouse', label: 'Warehouse' },
    ] }
    return <><output data-testid="config">{JSON.stringify(config)}</output>{createElement(component as (input: WorkflowInspectorProps) => React.ReactNode, props)}</>
  }
  try {
    root.render(<Fixture />)
    const mode = page.getByRole('combobox', { name: 'Continue after' })
    await expect.element(mode).toBeVisible()
    const trigger = mode.element()
    if (!(trigger instanceof HTMLElement)) return expect.unreachable()
    trigger.focus()
    await userEvent.keyboard('{ArrowDown}')
    const first = page.getByRole('option', { name: 'The first branch finishes' })
    await expect.element(first).toBeVisible()
    await expect.element(page.getByRole('option', { name: 'All branches finish' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(first).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => JSON.parse(host.querySelector('output')?.textContent ?? '{}')).toMatchObject({ mode: 'any' })
    await page.getByRole('button', { name: 'Branches' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Warehouse' }).click()
    await expect.poll(() => JSON.parse(host.querySelector('output')?.textContent ?? '{}')).toMatchObject({ branches: ['st_finance', 'st_warehouse'] })
  } finally {
    root.unmount()
    host.remove()
  }
})
