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

test('selects the ready Slack channel without keeping teammate recipients', async () => {
  const component = components.get('notify')
  if (!component) return expect.unreachable()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Fixture({ available }: { readonly available: boolean }) {
    const [config, onChange] = useState<WorkflowInspectorProps['config']>({
      channel: 'email', template: 'workflow', recipients: [{ kind: 'role', roleKey: 'owner', mode: 'each' }],
    })
    return <><output>{JSON.stringify(config)}</output>{createElement(component as (input: WorkflowInspectorProps) => React.ReactNode, {
      config, onChange, locale: 'en', fields: [], steps: [], slackAvailable: available,
    })}</>
  }
  try {
    root.render(<Fixture available={false} />)
    const channel = page.getByRole('combobox', { name: 'Delivery channel' })
    await channel.click()
    await expect.element(page.getByRole('option', { name: 'Email' })).toBeVisible()
    await expect.element(page.getByRole('option', { name: 'Slack' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    root.render(<Fixture available />)
    await channel.click()
    await page.getByRole('option', { name: 'Slack' }).click()
    await expect.poll(() => JSON.parse(host.querySelector('output')?.textContent ?? '{}')).toEqual({
      channel: 'slack', template: 'workflow', recipients: [],
    })
    await expect.element(page.getByText('Sends to the Slack channel configured in organization settings.')).toBeVisible()
    await expect.element(page.getByText('Notify teammates', { exact: true })).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove() }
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

test('picks an approved webhook by name and replaces unsupported draft options', async () => {
  const component = components.get('webhook')
  if (!component) return expect.unreachable()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const registered = 'https://receiver.example.test/workflow'
  function Fixture() {
    const [config, onChange] = useState<WorkflowInspectorProps['config']>({
      url: 'https://old.example.test', secretRef: 'legacy', payload: { count: '$submission.count' },
    })
    const props = { config, onChange, locale: 'en', fields: [], steps: [], webhooks: [{ value: registered, label: 'Finance callback' }],
      summaryFields: [{ value: 'amount', label: 'Amount' }] }
    return <><output>{JSON.stringify(config)}</output>{createElement(component as (input: WorkflowInspectorProps) => React.ReactNode, props)}</>
  }
  try {
    root.render(<Fixture />)
    const endpoint = page.getByRole('combobox', { name: 'Webhook destination' })
    await expect.element(endpoint).toBeVisible()
    const control = endpoint.element()
    if (!(control instanceof HTMLElement)) return expect.unreachable()
    control.focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: 'Finance callback', exact: true })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => JSON.parse(host.querySelector('output')?.textContent ?? '{}')).toEqual({ url: registered })
    await page.getByRole('button', { name: 'Webhook fields' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Amount' }).click()
    await expect.poll(() => JSON.parse(host.querySelector('output')?.textContent ?? '{}')).toEqual({ url: registered, payload: { amount: 'amount' } })
  } finally { root.unmount(); host.remove() }
})
