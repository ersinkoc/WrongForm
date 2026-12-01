import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { RatingControl, ScaleControl } from './score-controls.js'
import { ratingField } from './types/rating.js'
import { scaleField } from './types/scale.js'

type Mode = FieldRendererProps<unknown, number>['mode']
const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }
const ratingProps = ratingField.propsSchema.parse({ max: 3 })
const narrowProps = scaleField.propsSchema.parse({ min: 0, max: 2, minLabel: { en: 'Unlikely' }, maxLabel: { en: 'Likely' } })
const wideProps = scaleField.propsSchema.parse({ min: 0, max: 500 })

function common(mode: Mode, input: string) {
  return {
    state, mode, locale: 'en', t: (key: string) => key, onBlur() {},
    ids: { input, label: `${input}-label`, description: `${input}-help`, error: `${input}-error` },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  }
}

function Sample({ mode }: { readonly mode: Mode }) {
  const [rating, setRating] = useState<number | null>(null)
  const [scale, setScale] = useState<number | null>(null)
  const [wide, setWide] = useState<number | null>(null)
  return <main>
    <p id="rating-label">Service rating</p>
    <RatingControl {...common(mode, 'rating')} props={ratingProps} value={rating} onChange={setRating}
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/rating', typeVersion: 1, props: ratingProps, layout: { span: 12 }, key: 'rating' }} />
    <p id="scale-label">Recommendation</p>
    <ScaleControl {...common(mode, 'scale')} props={narrowProps} value={scale} onChange={setScale}
      node={{ id: 'nd_02', kind: 'field', type: 'core-fields/scale', typeVersion: 1, props: narrowProps, layout: { span: 12 }, key: 'scale' }} />
    <p id="wide-label">Wide scale</p>
    <ScaleControl {...common(mode, 'wide')} props={wideProps} value={wide} onChange={setWide}
      node={{ id: 'nd_03', kind: 'field', type: 'core-fields/scale', typeVersion: 1, props: wideProps, layout: { span: 12 }, key: 'wide' }} />
  </main>
}

test('exposes keyboard ratings, named scale endpoints and a numeric input for wide ranges', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Sample mode="fill" />))
    const rating = page.getByRole('radiogroup', { name: 'Service rating' })
    const scale = page.getByRole('radiogroup', { name: 'Recommendation' })
    const wide = page.getByRole('spinbutton', { name: 'Wide scale' })
    await userEvent.tab()
    await expect.element(rating.getByRole('radio', { name: '1 ★' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(rating.getByRole('radio', { name: '2 ★' })).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(rating.getByRole('radio', { name: '2 ★' })).toBeChecked()
    await expect.element(scale).toHaveAccessibleDescription('Unlikely Likely')
    await scale.getByRole('radio', { name: '0' }).click()
    await expect.element(scale.getByRole('radio', { name: '0' })).toBeChecked()
    await wide.fill('120')
    await expect.element(wide).toHaveValue(120)
    flushSync(() => root.render(<Sample mode="readonly" />))
    await expect.element(rating.getByRole('radio', { name: '2 ★' })).toBeDisabled()
    await expect.element(wide).toHaveAttribute('readonly')
  } finally { root.unmount(); host.remove() }
})
