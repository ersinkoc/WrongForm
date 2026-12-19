import { ESLint } from 'eslint'
import { expect, test } from 'vitest'

const lint = new ESLint()

test.each(['fixture.ts', 'fixture.mjs'])('rejects coercive equality in %s', async file => {
  const [result] = await lint.lintText(`export const equal = (value) => value == '2'
export const differs = (value) => value != false`, { filePath: `apps/server/src/${file}` })
  expect(result?.messages).toMatchObject([
    { ruleId: 'eqeqeq', severity: 2, line: 1 },
    { ruleId: 'eqeqeq', severity: 2, line: 2 },
  ])
})

test('allows strict equality, explicit nullish checks and WFX source', async () => {
  const [result] = await lint.lintText(`
export const isTwo = (value: unknown) => value === 2
export const present = (value: unknown) => value != null
export const missing = (value: unknown) => value == null
export const rule = 'quantity == 2'
`, { filePath: 'apps/server/src/fixture.ts' })
  expect(result?.messages).toEqual([])
})
