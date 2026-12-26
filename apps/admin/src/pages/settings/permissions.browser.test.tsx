import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createAdminI18n } from '../../i18n.js'
import { PermissionChoices, PermissionSummary } from './permissions.js'

test('describes permissions in the panel language and keeps unknown codes', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn()
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('tr')}>
      <PermissionChoices label="İzinler" options={['custom:run', 'submissions:delete', 'forms:read']} initial={['forms:read']} onChange={change} />
      <PermissionSummary permissions={['submissions:read', 'forms:read']} />
    </I18nProvider>))
    expect(page.getByRole('checkbox').elements()).toHaveLength(3)
    const other = page.getByRole('group', { name: 'Diğer' })
    expect(other.getByRole('checkbox').elements()).toHaveLength(1)
    await expect.element(page.getByRole('checkbox', { name: 'Formları görür forms:read' })).toBeChecked()
    await page.getByRole('group', { name: 'Yanıtlar' }).getByRole('checkbox', { name: 'Yanıtları siler submissions:delete' }).click()
    expect(change).toHaveBeenCalledWith('submissions:delete', true)
    await page.getByText('2 izin').click()
    await expect.element(page.getByText('Yanıtları görür', { exact: true }).last()).toBeVisible()
  } finally {
    root.unmount()
    host.remove()
  }
})
