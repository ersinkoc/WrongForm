import { useState } from 'react'
import type { ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { MatrixControl } from './choice-controls.js'
import { matrixField } from './types/matrix.js'
import type { MatrixValue } from './types/matrix.js'

const props = matrixField.propsSchema.parse({
  rows: [{ value: 'a', label: { en: 'Safety' } }, { value: 'b', label: { en: 'School' }, visible: 'children' }],
  columns: [{ value: 'x', label: { en: 'Good' } }, { value: 'y', label: { en: 'Poor' }, visible: 'poor' }],
})

function Sample({ children, poor = true, mode = 'fill' }: { readonly children: boolean; readonly poor?: boolean; readonly mode?: 'fill' | 'design' }) {
  const [stored, setStored] = useState<MatrixValue>({})
  const expressionProps = { 'rows.1.visible': children, 'columns.1.visible': poor }
  const value = matrixField.resolveValue?.(stored, props, expressionProps) ?? null
  return <main>
    <p id="care-label">Care</p>
    <MatrixControl mode={mode} locale="en" t={key => key} onBlur={() => {}} props={props} value={value}
      ids={{ input: 'care', label: 'care-label', description: 'care-help', error: 'care-error' }}
      state={{ visible: true, enabled: true, readonly: false, required: false, value, issues: [], expressionProps }}
      uploads={{ async upload(): Promise<never> { throw new Error('No file field') } }} dataSource={async () => []}
      onChange={next => setStored({ ...stored, ...next })}
      node={{ kind: 'field', typeVersion: 1, layout: { span: 12 }, id: 'nd_01', type: 'core-fields/matrix', key: 'care', props }} />
  </main>
}

test('follows row and column rules and announces answers that a rule removed', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (sample: ReactElement) => flushSync(() => root.render(sample))
  const school = page.getByRole('radiogroup', { name: 'School' })
  const safety = page.getByRole('radiogroup', { name: 'Safety' })
  const notice = page.getByRole('status')
  try {
    render(<Sample children={false} />)
    await expect.element(safety).toBeVisible()
    expect(school.query()).toBeNull()
    await expect.element(notice).toBeEmptyDOMElement()
    render(<Sample children />)
    await school.getByRole('radio', { name: 'Good' }).click()
    await safety.getByRole('radio', { name: 'Poor' }).click()
    await expect.element(notice).toBeEmptyDOMElement()

    render(<Sample children={false} />)
    expect(school.query()).toBeNull()
    await expect.element(notice).toHaveTextContent('form.matrixAnswersRemoved')
    render(<Sample children />)
    await expect.element(school.getByRole('radio', { name: 'Good' })).toBeChecked()
    await expect.element(notice).toBeEmptyDOMElement()

    render(<Sample children poor={false} />)
    expect(page.getByRole('radio', { name: 'Poor' }).query()).toBeNull()
    await expect.element(notice).toHaveTextContent('form.matrixAnswersRemoved')
    await safety.getByRole('radio', { name: 'Good' }).click()
    await expect.element(notice).toBeEmptyDOMElement()

    render(<Sample children={false} poor={false} mode="design" />)
    await expect.element(school.getByRole('radio', { name: 'Poor' })).toBeVisible()
  } finally { root.unmount(); host.remove() }
})
