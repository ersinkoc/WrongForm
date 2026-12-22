import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const respondentChoicePlugin = {
  id: 'choice-fixture', package: '@wrongform/plugin-choice-fixture', version: '1.0.0', trust: 'core',
} as const

const runtime = `
import { v } from '@oxog/vld'
import { jsx } from 'react/jsx-runtime'

export default function setup(ctx) {
  ctx.fields.register({ name: 'city', version: 1, kind: 'field', category: 'choice', icon: 'text', label: { en: 'City' },
    propsSchema: v.strictObject({ optionsSource: v.unknown() }), defaultProps: {}, valueSchema: () => v.string(), exprType: 'string' })
  ctx.fields.registerRenderer('city', ({ ids, control, state, value, locale, mode, onChange, onBlur }) => {
    const selected = typeof value === 'string' ? value : ''
    const options = state.options ?? []
    const waiting = selected && !options.some(option => option.value === selected)
    return jsx('select', {
      id: ids.input, ...control, value: selected, disabled: mode !== 'fill' || !state.enabled, onBlur,
      onChange: event => onChange(event.currentTarget.value || null), children: [
        jsx('option', { value: '', children: 'Select a city' }, 'empty'),
        ...(waiting ? [jsx('option', { value: selected, disabled: true, children: selected }, 'previous')] : []),
        ...options.map(option => jsx('option', { value: option.value, children: option.label[locale] ?? option.label.en }, option.value)),
      ],
    })
  })
}
`

export async function writeRespondentChoiceFixture(directory: string) {
  const { id, package: name, version, trust } = respondentChoicePlugin
  const packageDir = join(directory, 'node_modules', name)
  const dist = join(packageDir, 'dist')
  await mkdir(dist, { recursive: true })
  await Promise.all([
    writeFile(join(packageDir, 'package.json'), JSON.stringify({ name, version, type: 'module' })),
    writeFile(join(dist, 'runtime.js'), runtime),
    writeFile(join(dist, 'plugin.json'), JSON.stringify({
      id, version, trust, engine: '>=0.9.0 <2.0.0', author: 'WrongForm', license: 'MIT', displayName: { en: 'Test choices' },
      description: { en: 'Runtime choices test fixture' }, contributes: ['fields', 'dataSources'], entries: { runtime: './runtime.js' },
      integrity: { runtime: 'sha256-' + createHash('sha256').update(runtime).digest('base64') },
    })),
  ])
}
