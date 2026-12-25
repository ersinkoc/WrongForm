import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { DeviceControl, LanguageControl } from './session-info-control.js'

function common(input: string, mode: FieldRendererProps<unknown, string>['mode'], locale: string) {
  return {
    mode, locale, t: (key: string) => key, onBlur() {}, onChange() {},
    ids: { input, label: `${input}-label`, description: `${input}-help`, error: `${input}-error` },
    state: { visible: true, enabled: true, readonly: false, required: false, value: null, issues: [] },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  }
}
const node = { kind: 'field', id: 'nd_01', type: 'core-fields/language', typeVersion: 1, key: 'answer', layout: { span: 12 }, props: {} } as const

test('names the form language in the respondent language and hides the value behind a notice', async () => {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  function show(locale: string, mode: 'fill' | 'design' = 'fill') {
    flushSync(() => root.render(<main>
      <p id="language-label">Language</p>
      <LanguageControl {...common('language', mode, locale)} node={node} props={{ display: 'text' }} value={locale} />
      <p id="type-label">Type</p>
      <DeviceControl {...common('type', mode, locale)} node={node} props={{ info: 'type', display: 'text' }} value="mobile" />
      <p id="browser-label">Browser</p>
      <DeviceControl {...common('browser', mode, locale)} node={node} props={{ info: 'browser', display: 'notice' }} value="Firefox" />
      <p id="os-label">System</p>
      <DeviceControl {...common('os', mode, locale)} node={node} props={{ info: 'os', display: 'text' }} value={null} />
    </main>))
  }
  try {
    show('en')
    const output = (name: string) => page.getByRole('status', { name, exact: true })
    await expect.element(output('Language')).toHaveTextContent('English')
    await expect.element(output('Type')).toHaveTextContent('form.deviceMobile')
    await expect.element(output('Browser')).toHaveTextContent('form.filledAutomatically')
    await expect.element(output('System')).toHaveTextContent('—')
    expect(container.textContent).not.toContain('Firefox')
    show('tr')
    await expect.element(output('Language')).toHaveTextContent('Türkçe')
    show('en', 'design')
    await expect.element(output('Language')).toHaveTextContent('form.filledAutomatically')
  } finally { root.unmount(); container.remove() }
})
