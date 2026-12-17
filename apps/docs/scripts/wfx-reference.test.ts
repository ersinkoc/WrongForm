import { readFile } from 'node:fs/promises'
import { standardFunctions } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { assertWfxCoverage, extractWfxReference } from './wfx-reference.js'

const source = new URL('../../../docs/specs/05-expression-language.md', import.meta.url)

test('extracts grouped names, unescapes pipes and matches the shipped functions', async () => {
  const data = extractWfxReference(await readFile(source, 'utf8'))
  assertWfxCoverage(data, standardFunctions.map(({ name }) => name))
  expect(data.functions.find(({ name }) => name === 'max')?.signature).toBe('(...numbers | list<number>) → number')
  expect(data.functions.find(({ name }) => name === 'sum')?.description).toContain('$item.qty')
  expect(data.operators.at(-1)).toEqual({ precedence: 9, tokens: ['? :'] })
  expect(data.context.some(([name]) => name.includes('$item.name'))).toBe(true)
  expect(data.types.some(([name]) => name === '`number`')).toBe(true)
  expect(data.limits.some(([, , outcome]) => outcome.includes('expr.too_long'))).toBe(true)
  expect(data.grammar).toContain('list_literal')
})

test('rejects discrepancies and malformed specification tables', async () => {
  const spec = await readFile(source, 'utf8')
  const data = extractWfxReference(spec)
  const names = standardFunctions.map(({ name }) => name).filter(name => name !== 'sum')
  expect(() => assertWfxCoverage(data, [...names, 'futureFunction'])).toThrow('undocumented: futureFunction; unavailable: sum')
  expect(() => extractWfxReference(spec.replace('| `amount` | `(money) → number` | Ana birim |', '| `amount` |'))).toThrow('Invalid WFX table row in section 6')
  expect(() => extractWfxReference(spec.replace('| `amount` |', '| `money` |'))).toThrow('Duplicate WFX function money')
})
