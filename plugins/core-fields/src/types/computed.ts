import { v } from '@oxog/vld'
import { valueSchema } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef, Value } from '@wrongform/plugin-sdk/client'

const propsSchema = v.strictObject({
  display: v.enum(['text', 'number', 'money', 'hidden']).meta({ title: 'builder.property.computedDisplay' }).default('text'),
})

export type ComputedProps = v.infer<typeof propsSchema>

export const computedField: Extract<FieldTypeDef<ComputedProps, Value>, { kind: 'field' }> = {
  name: 'computed', version: 1, kind: 'field', category: 'computed', icon: 'number',
  label: { en: 'Computed value', tr: 'Hesaplanan değer' }, propsSchema, defaultProps: { display: 'text' },
  exprType: 'unknown', defaultValueExpression: 'null', designOnly: props => props.display === 'hidden',
  valueSchema: () => valueSchema,
  check(node) {
    return node.logic?.value?.trim() ? [] : [{
      code: 'core-fields.computed_formula_required', severity: 'error', path: ['nodes', node.id, 'logic', 'value'],
      message: 'A computed field requires a value formula.',
    }]
  },
  ai: { description: 'A read-only answer derived from the formula in logic.value. The display option changes presentation.' },
}
