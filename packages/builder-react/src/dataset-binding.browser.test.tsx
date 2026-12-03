import type { Node, Op } from '@wrongform/builder-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { DatasetBinding } from './dataset-binding.js'
import type { BuilderDataset, DatasetLoader } from './dataset-binding.js'

const draft: Node = {
  id: 'nd_01', kind: 'field', type: 'core-fields/select', typeVersion: 1, key: 'city', layout: { span: 12 },
  props: { options: [{ value: 'manual', label: { en: 'Manual option' } }] },
}
const dataset: BuilderDataset = {
  key: 'offices', name: 'Office directory', rowKeyColumn: 'code', columns: [
    { key: 'code', label: 'Number code', type: 'number' }, { key: 'city', label: 'City name', type: 'string' },
    { key: 'active', label: 'Active flag', type: 'boolean' },
  ],
}

test('selects a compatible dataset binding and preserves the manual options on return', async () => {
  const load = vi.fn<DatasetLoader>(async () => [dataset])
  const applied = vi.fn()
  function Sample() {
    const [node, setNode] = useState(draft)
    function save(ops: readonly Op[]) {
      const op = ops[0]
      if (op?.kind !== 'node.set' || typeof op.value !== 'object' || op.value === null || Array.isArray(op.value)) {
        throw new Error('Expected an option source operation')
      }
      applied(op.value)
      setNode({ ...node, props: { ...op.value } })
    }
    return <DatasetBinding key={JSON.stringify(node.props.optionsSource ?? null)} node={node} load={load}
      planOptions={value => ({ ops: [{ kind: 'node.set', nodeId: node.id, path: ['props'], value }] })} save={save}
      locale="en" references={() => []} highlightReference={() => {}} t={key => key} />
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<Sample />))
  try {
    expect(load).not.toHaveBeenCalled()
    const source = page.getByRole('combobox', { name: 'builder.optionSource' })
    await source.click()
    await page.getByRole('option', { name: 'builder.optionSourceDataset' }).click()
    await page.getByRole('combobox', { name: 'builder.datasetName' }).fill('Office')
    await page.getByRole('option', { name: 'Office directory' }).click()
    await page.getByRole('combobox', { name: 'builder.datasetValue' }).click()
    expect(page.getByRole('option', { name: 'Active flag' }).query()).toBeNull()
    await page.getByRole('option', { name: 'Number code' }).click()
    await page.getByRole('combobox', { name: 'builder.datasetLabel' }).click()
    expect(page.getByRole('option', { name: 'Number code' }).query()).toBeNull()
    await page.getByRole('option', { name: 'City name' }).click()
    await page.getByText('builder.datasetFilter', { exact: true }).click()
    await page.getByRole('textbox', { name: 'builder.datasetExpression' }).fill('$row.active == true')
    await page.getByRole('button', { name: 'builder.applyOptionSource' }).click()
    expect(applied).toHaveBeenLastCalledWith({ ...draft.props, optionsSource: {
      kind: 'dataset', datasetKey: 'offices', valueColumn: 'code', labelColumn: 'city', filter: '$row.active == true',
    } })
    await source.click()
    await page.getByRole('option', { name: 'builder.optionSourceStatic' }).click()
    await page.getByRole('button', { name: 'builder.applyOptionSource' }).click()
    expect(applied).toHaveBeenLastCalledWith(draft.props)
  } finally { root.unmount(); host.remove() }
})
