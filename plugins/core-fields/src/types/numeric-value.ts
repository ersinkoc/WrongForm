import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'

export const numericValue = {
  exprType: 'number',
  isEmpty: (value: unknown) => value === null || value === undefined,
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } }],
    cells: value => [value ?? null],
  },
} satisfies Pick<FieldTypeDef<unknown, number>, 'exprType' | 'isEmpty' | 'export'>
