import { newBuilderNode, parseBuilderField } from '@wrongform/builder-core'
import type { Node, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FieldOptions } from './field-options.js'
import type { ScoreSourceOption } from './score-questions.js'

const propsSchema = {
  safeParse: (props: unknown) => ({ success: true as const, data: props as Record<string, unknown> }),
  toJSONSchema: () => ({ type: 'object', required: ['questions', 'thresholds'], properties: {
    questions: { type: 'array', items: {}, 'x-wrongform-ui': 'score-questions', default: [] },
    thresholds: { type: 'array', 'x-wrongform-ui': 'input-rows', default: [], items: { type: 'object', required: ['value', 'label', 'min', 'max'],
      properties: { value: { type: 'string' }, label: {}, min: { type: 'number', title: 'min' }, max: { type: 'number', title: 'max' } } } },
  } }),
}
const entry = parseBuilderField({ id: 'sample/score', version: 1, label: { en: 'Score' }, defaultProps: { questions: [], thresholds: [] }, propsSchema: propsSchema.toJSONSchema() })
  ?? expect.unreachable('Expected field metadata')
const sourceNode = { id: 'nd_01', key: 'color', kind: 'field', type: 'sample/input', typeVersion: 1, props: {}, layout: { span: 12 } } as const
const options = ['red', 'blue'].map(value => ({ value, label: { en: value } }))
const sources: ScoreSourceOption[] = [
  { node: sourceNode, source: 'color', kind: 'options', label: 'Color', options },
  { node: sourceNode, source: 'age', kind: 'number', label: 'Age' },
  { node: sourceNode, source: 'grid', kind: 'cells', label: 'Grid', options, rows: [{ value: 'speed', label: { en: 'Speed' } }] },
]

test('sets the points of each question and the result ranges', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(ops: readonly Op[]) => void>()
  const t = (key: string, params?: Readonly<Record<string, unknown>>) => [key, params?.number ?? params?.name].filter(Boolean).join(' ')
  const show = (node: Node) => flushSync(() => root.render(<FieldOptions key={JSON.stringify(node.props)} node={node} definition={{ kind: 'field', propsSchema }} properties={entry.properties ?? []}
    locale="en" fieldData={undefined} references={() => []} scoreSources={sources} t={t}
    planOptions={props => ({ ops: [{ kind: 'node.set', nodeId: node.id, path: ['props'], value: props }] })} save={save} />))
  const apply = async () => {
    await page.getByRole('button', { name: 'builder.applyOptions' }).click()
    const op = save.mock.lastCall?.[0][0]
    return op?.kind === 'node.set' ? op.value : expect.unreachable('Expected saved options')
  }
  const add = async (name: string) => {
    await page.getByRole('combobox', { name: 'builder.score.addQuestion' }).click()
    await page.getByRole('option', { name }).click()
  }
  const node = newBuilderNode(entry, 'en')
  try {
    show(node)
    await add('Color')
    await page.getByRole('group', { name: 'Color' }).getByRole('spinbutton', { name: 'red' }).fill('5')
    await page.getByRole('group', { name: 'Color' }).getByRole('spinbutton', { name: 'blue' }).fill('-1.5')
    await add('Age')
    const age = page.getByRole('group', { name: 'Age' })
    await age.getByRole('combobox').click()
    await page.getByRole('option', { name: 'builder.score.rangesMode' }).click()
    await age.getByRole('spinbutton', { name: 'builder.score.from' }).fill('18')
    await age.getByRole('spinbutton', { name: 'builder.score.points' }).fill('3')
    await add('Grid')
    await page.getByRole('group', { name: 'Speed' }).getByRole('spinbutton', { name: 'blue' }).fill('2')
    await expect.element(page.getByRole('combobox', { name: 'builder.score.addQuestion' })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'builder.addInputRange' }).click()
    await page.getByRole('textbox', { name: 'builder.inputRange 1' }).fill('Low')
    await page.getByRole('button', { name: 'builder.inputRangeSettings 1' }).click()
    await page.getByRole('spinbutton', { name: 'min' }).fill('0')
    await page.getByRole('spinbutton', { name: 'max' }).fill('10')
    const value = expect.stringMatching(/./u)
    expect(await apply()).toEqual({ thresholds: [{ value, label: { en: 'Low' }, min: 0, max: 10 }], questions: [
      { value, source: 'color', points: { red: 5, blue: -1.5 } }, { value, source: 'age', ranges: [{ min: 18, points: 3 }] },
      { value, source: 'grid', cells: { speed: { blue: 2 } } },
    ] })
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)

    show({ ...node, props: { thresholds: [], questions: [{ value: 'q1', source: 'gone', points: { x: 1 } }, { value: 'q2', source: 'color', points: { old: 9, red: 5 } }] } } as Node)
    await expect.element(page.getByText('builder.score.unavailable')).toBeVisible()
    await page.getByRole('button', { name: 'builder.score.removeQuestion gone' }).click()
    await page.getByRole('spinbutton', { name: 'blue' }).fill('1')
    expect(await apply()).toEqual({ thresholds: [], questions: [{ value: 'q2', source: 'color', points: { red: 5, blue: 1 } }] })
  } finally { root.unmount(); host.remove() }
})
