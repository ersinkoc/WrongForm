import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { HiddenControl } from './hidden-control.js'
import { ScoreControl } from './score-control.js'
import type { ScoreProps } from './types/score.js'

const props: ScoreProps = { questions: [], display: 'form', thresholds: [
  { value: 'high', label: { tr: 'Yüksek' }, min: 10, max: 20, feedback: { tr: 'Tebrikler', en: 'Well done' } }] }
const node = { kind: 'field', id: 'nd_01', type: 'core-fields/score', typeVersion: 1, key: 'score', layout: { span: 12 }, props: {} } as const

test('shows the score with its result and names the display choice in the builder', async () => {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const common = (mode: FieldRendererProps<unknown, number>['mode']) => ({
    node, mode, locale: 'en', defaultLocale: 'tr', t: (key: string) => key, onBlur() {}, onChange() {},
    ids: { input: 'score', label: 'score-label', description: 'score-help', error: 'score-error' },
    state: { visible: true, enabled: true, readonly: false, required: false, value: null, issues: [] },
    uploads: { async upload(): Promise<never> { throw new Error('No file field') } }, dataSource: async () => [],
  })
  const show = (mode: 'fill' | 'design', value: number | null, display: ScoreProps['display'] = 'form') => flushSync(() => root.render(<main>
    <p id="score-label">Score</p><ScoreControl {...common(mode)} props={{ ...props, display }} value={value} /></main>))
  const output = page.getByRole('status', { name: 'Score' })
  try {
    show('fill', 12.5)
    await expect.element(output).toHaveTextContent('12.5 · YüksekWell done')
    show('fill', 3)
    await expect.element(output).not.toHaveTextContent('Yüksek')
    for (const [display, text] of [['form', 'form.scoreShown'], ['receipt', 'form.scoreAfterSubmit'], ['hidden', 'form.scoreHidden']] as const) {
      show('design', 3, display)
      await expect.element(output).toHaveTextContent(text)
    }
    flushSync(() => root.render(<main><p id="score-label">Source</p><HiddenControl {...common('readonly')} props={{ source: 'url', param: 'ref' }} value="newsletter" /></main>))
    await expect.element(page.getByRole('status', { name: 'Source' })).toHaveTextContent('newsletter')
  } finally { root.unmount(); container.remove() }
})
