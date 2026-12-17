import type { BuilderPanelProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PluginPanelTabs } from './plugin-panels.js'

test('contains a panel render error and protects the live draft from panel mutations', async () => {
  const schema: BuilderPanelProps['schema'] = {
    schemaVersion: 1,
    settings: {
      defaultLocale: 'en', locales: ['en'], mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
      limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 },
      statuses: [], analytics: { enabled: false },
    },
    pages: [{ id: 'pg_first', children: [] }], nodes: {}, variables: [], plugins: {},
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  }
  const error = vi.fn()
  function Sample() {
    const [selected, select] = useState('base')
    return <PluginPanelTabs selected={selected} onSelect={select} scope={{ schema, selection: [], locale: 'en' }}
      label="Editor panels" defaultLabel="Editor tools" unavailable="This panel is unavailable."
      items={[{ name: 'broken/panel', area: 'left', label: { en: 'Broken panel' }, component() { throw new Error('test panel') } },
        { name: 'mutator/panel', area: 'left', label: { en: 'Mutating panel' }, component(props) {
          Object.assign(props.schema, { pages: [] })
          return <p>Panel loaded</p>
        } }]}>
      <button type="button">Add field</button>
    </PluginPanelTabs>
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host, { onCaughtError: error })
  try {
    flushSync(() => root.render(<Sample />))
    await page.getByRole('tab', { name: 'Broken panel' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('This panel is unavailable.')
    expect(error).toHaveBeenCalled()
    await page.getByRole('tab', { name: 'Mutating panel' }).click()
    await expect.element(page.getByText('Panel loaded')).toBeVisible()
    expect(schema.pages).toHaveLength(1)
    await page.getByRole('tab', { name: 'Editor tools' }).click()
    await expect.element(page.getByRole('button', { name: 'Add field' })).toBeVisible()
  } finally { root.unmount(); host.remove() }
})
