import { v } from '@oxog/vld'
import { defineFieldType, valueSchema } from '@wrongform/plugin-sdk/client'
import type { Value } from '@wrongform/plugin-sdk/client'

const parameter = v.string().regex(/^[a-z][a-z0-9_]{0,63}$/u).refine(key => key !== 'constructor' && key !== 'prototype', 'Use a safe parameter key.')
const propsSchema = v.strictObject({
  source: v.enum(['expr', 'prefill', 'url']).meta({ title: 'builder.hiddenSource' }).default('expr'),
  param: parameter.meta({ title: 'builder.hiddenParameter' }).exactOptional(),
}).refine(({ source, param }) => source === 'expr' || param !== undefined, 'Enter a parameter key for the selected source.')
export type HiddenProps = v.infer<typeof propsSchema>

function managedValueExpression({ source, param }: HiddenProps): string | undefined {
  if (source !== 'expr' && param) return `$link.${source}.${param}`
}

export const hiddenField = defineFieldType<HiddenProps, Value>({
  name: 'hidden', version: 1, kind: 'field', category: 'computed', icon: 'text',
  label: { en: 'Hidden value', tr: 'Gizli değer' }, propsSchema, defaultProps: { source: 'expr' },
  defaultValueExpression: 'null', managedValueExpression, designOnly: () => true,
  exprType: 'unknown', valueSchema: () => valueSchema,
  check(node) {
    const props = propsSchema.safeParse(node.props).data
    if (!props) return []
    const expected = managedValueExpression(props)
    if (node.logic?.value !== undefined && (expected === undefined || node.logic.value === expected)) return []
    return [{ code: 'core-fields.hidden_value_source', severity: 'error', path: ['nodes', node.id, 'logic', 'value'],
      message: 'Set a value expression that matches the hidden field source.' }]
  },
  ai: { description: 'Hidden computed answer. The expr source uses WFX. Prefill or URL sources use a named server-owned link parameter.' },
})
