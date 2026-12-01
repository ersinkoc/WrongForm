import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'

const finite = v.number().refine(Number.isFinite, 'Expected a finite number.')
const propsSchema = v.strictObject({
  min: finite.exactOptional(), max: finite.exactOptional(),
  step: v.number().positive().refine(Number.isFinite, 'Expected a finite step.').exactOptional(),
  decimals: v.number().int().min(0).max(15).exactOptional(),
  unit: v.string().min(1).max(32).exactOptional(),
  thousandsSeparator: v.boolean().default(false),
}).refine(({ min, max }) => min === undefined || max === undefined || min <= max, 'Minimum must be at most maximum.')

export type NumberProps = v.infer<typeof propsSchema>

function close(actual: number, expected: number): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false
  const scale = Math.max(Math.abs(actual), Math.abs(expected), Number.MIN_VALUE)
  return Math.abs(actual - expected) <= Number.EPSILON * scale * 4
}

export const numberField = defineFieldType<NumberProps, number>({
  name: 'number', version: 1, kind: 'field', category: 'basic', icon: 'number',
  label: { en: 'Number', tr: 'Sayı' }, propsSchema, defaultProps: { thousandsSeparator: false },
  valueSchema: () => finite, exprType: 'number',
  isEmpty: (value: unknown) => value === null || value === undefined,
  validate(value, { min, max, step, decimals }) {
    const issues = []
    if (min !== undefined && value < min) issues.push({
      code: 'core-fields.number_min', message: { en: `Use a number at least ${min}.`, tr: `En az ${min} olan bir sayı kullan.` },
    })
    if (max !== undefined && value > max) issues.push({
      code: 'core-fields.number_max', message: { en: `Use a number at most ${max}.`, tr: `En fazla ${max} olan bir sayı kullan.` },
    })
    if (step !== undefined) {
      const position = (value - (min ?? 0)) / step
      if (!close(position, Math.round(position))) issues.push({
        code: 'core-fields.number_step', message: { en: `Use increments of ${step}.`, tr: `${step} adımlarla bir değer kullan.` },
      })
    }
    if (decimals !== undefined && !close(value, Number(value.toFixed(decimals)))) issues.push({
      code: 'core-fields.number_decimals', message: { en: `Use at most ${decimals} decimal places.`, tr: `En fazla ${decimals} ondalık basamak kullan.` },
    })
    return issues
  },
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } }],
    cells: value => [value ?? null],
  },
  ai: { description: 'A finite number such as a quantity, measurement, or score.', propsHint: 'min and max are inclusive. step starts at min or zero.' },
})
