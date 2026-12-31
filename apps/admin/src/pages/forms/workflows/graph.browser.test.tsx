import { I18nProvider } from '@oxog/i18n-react'
import type { WorkflowStep } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { createAdminI18n } from '../../../i18n.js'
import { WorkflowGraph } from './graph.js'

test.for([['en', 'Approved', 'Other results'], ['tr', 'Onaylandı', 'Diğer sonuçlar']] as const)(
  'names known results on the connections in %s', ([locale, approved, other]) => {
    const step: WorkflowStep = { id: 'st_review', type: 'workflow-core-steps/approval', name: { en: 'Review' }, config: {},
      transitions: [{ on: 'approved', to: '$end' }, { on: 'custom_result', to: '$end' }, { on: '*', to: '$end' }] }
    const host = document.createElement('main')
    document.body.append(host)
    const root = createRoot(host)
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n(locale)}>
      <WorkflowGraph steps={[step]} start={step.id} selected={undefined} editable={false} select={() => {}} />
    </I18nProvider>))
    try {
      expect([...host.querySelectorAll('svg text')].map(label => label.textContent)).toEqual([approved, 'custom_result', other])
    } finally { root.unmount(); host.remove() }
  })

test('places a step where the pointer lifts, before the last move renders', async () => {
  const step: WorkflowStep = { id: 'st_review', type: 'workflow-core-steps/set-status', name: { en: 'Review' },
    config: {}, transitions: [], position: { x: 40, y: 40 } }
  const place = vi.fn()
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}>
    <WorkflowGraph steps={[step]} start={step.id} selected={undefined} editable select={() => {}} place={place} reset={() => {}} />
  </I18nProvider>))
  try {
    await expect.element(page.getByRole('button', { name: /Review/u })).toBeVisible()
    const node = page.getByRole('button', { name: /Review/u }).element()
    const send = (type: string, clientX: number, clientY: number) => node.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, clientX, clientY,
    }))
    send('pointerdown', 100, 100)
    send('pointerup', 102, 100)
    expect(place).not.toHaveBeenCalled()

    send('pointerdown', 100, 100)
    send('pointermove', 130, 110)
    send('pointermove', 190, 160)
    send('pointerup', 190, 160)
    expect(place).toHaveBeenCalledExactlyOnceWith('st_review', { x: 130, y: 100 })
  } finally { root.unmount(); host.remove() }
})
