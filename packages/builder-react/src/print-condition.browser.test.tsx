import { newBuilderNode, parseBuilderField } from '@wrongform/builder-core'
import type { FieldRuleSetting, Node } from '@wrongform/builder-core'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { NodeSettings } from './node-settings.js'
import { FieldLogic } from './rule-panel.js'

const text = parseBuilderField({ id: 'sample/text', version: 1, label: { en: 'Text' }, defaultProps: {}, propsSchema: { type: 'object', properties: {} } })
  ?? expect.unreachable('Expected field metadata')
const base = newBuilderNode(text, 'en')

function mount() {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  return { render: (node: ReactNode) => { flushSync(() => root.render(node)) }, close() { root.unmount(); host.remove() } }
}

test('applies a print expression from the logic panel and hands the switch over to the rule', async () => {
  const view = mount()
  const apply = vi.fn<(setting: FieldRuleSetting, value: boolean | string, label: string) => null>(() => null)
  const settings = (node: Node) => <NodeSettings key={String(node.print?.hidden)} node={node} locale="en" checkPrintLabel={() => true} save={vi.fn()} t={key => key} />
  try {
    view.render(<FieldLogic logic={undefined} printHidden={undefined} fields={[]} explain={() => undefined} emptyChecks={[]} locale="en"
      references={() => []} highlightReference={() => undefined} apply={apply} t={key => key} />)
    await page.getByRole('button', { name: 'builder.printVisibility' }).click()
    await page.getByRole('tab', { name: 'builder.ruleSource' }).click()
    await page.getByRole('textbox', { name: 'builder.ruleExpression' }).fill('applicant == "person"')
    await page.getByRole('button', { name: 'builder.applyPrintRule' }).click()
    expect(apply).toHaveBeenCalledWith('printHidden', 'applicant == "person"', 'builder.applyPrintRule')

    view.render(settings({ ...base, print: { hidden: 'applicant == "person"' } }))
    await page.getByRole('button', { name: 'builder.printSettings' }).click()
    const hidden = page.getByRole('switch', { name: 'builder.hideInPrint' })
    await expect.element(hidden).toBeDisabled()
    await expect.element(page.getByText('builder.requiredByRule')).toBeVisible()

    view.render(settings({ ...base, print: { hidden: true } }))
    await page.getByRole('button', { name: 'builder.printSettings' }).click()
    await expect.element(hidden).toBeEnabled()
    await expect.element(hidden).toBeChecked()
  } finally { view.close() }
})
