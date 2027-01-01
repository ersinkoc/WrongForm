import { I18nProvider } from '@oxog/i18n-react'
import { WrongformApiError } from '@wrongform/sdk'
import type { AccountProfile, Dashboard } from '@wrongform/sdk'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { RequestError, TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { answerText, shortValue } from '../inbox/response-display.js'
import { DashboardMetrics } from './metrics.js'

const id = (prefix: string) => prefix + '_00000000000000000000000001'
const profile: AccountProfile = {
  user: { id: id('usr'), email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['analytics:manage'], workspaces: {} },
}

function mount(children: ReactNode) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>{children}</TenantScope></I18nProvider>))
  return { host, unmount() { root.unmount(); host.remove() } }
}

test('neighbouring counters share a phone row and one without a partner keeps the row', async () => {
  const types = ['count', 'count', 'count', 'trend', 'count']
  const dashboard: Dashboard = { id: id('dsh'), createdBy: id('usr'), revision: '1', createdAt: '2026-12-03T08:30:00Z', updatedAt: '2026-12-03T08:30:00Z',
    definition: { name: 'Overview', visibility: { kind: 'private' },
      widgets: types.map((type, index) => ({ id: 'w' + index, type: 'analytics/' + type, config: {} })),
      layout: types.map((_, index) => ({ widgetId: 'w' + index, x: 0, y: index * 2, w: 4, h: 2 })) } }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ code: 'dashboard.widget.not_found' }, { status: 404 })))
  const { host, unmount } = mount(<DashboardMetrics dashboard={dashboard} plugins={[]} />)
  try {
    await expect.element(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible()
    const cards = [...host.querySelector('.grid-cols-2')?.children ?? []]
    expect(cards.map(card => card.classList.contains('col-span-2'))).toEqual([false, false, true, true, true])
  } finally { unmount(); vi.unstubAllGlobals() }
})

test('explains why a component of a disabled plugin is rejected', async () => {
  const { unmount } = mount(<RequestError error={new WrongformApiError(422, 'validation.dashboard_widget')} />)
  try { await expect.element(page.getByRole('alert')).toHaveTextContent('This component could not be added. Ask an administrator whether its plugin is turned on.') }
  finally { unmount() }
})

test('writes decimals in the panel language without grouping', () => {
  expect([28500.5, 2026, null].map(value => shortValue(value, 'tr'))).toEqual(['28500,5', '2026', '—'])
  expect(shortValue([1.5, 'x'], 'en')).toBe('1.5, x')
  const choice = { field: 'values.leave', kind: 'textList', options: [{ value: 'annual', label: { en: 'Annual leave', tr: 'Yıllık izin' } }] } as const
  expect(answerText('annual', { ...choice, options: [...choice.options] }, 'tr')).toBe('Yıllık izin')
  expect(answerText(['annual', 'older'], { ...choice, options: [...choice.options] }, 'de')).toBe('Annual leave, older')
  expect(answerText(null, undefined, 'tr')).toBe('—')
})
