import { ESLint } from 'eslint'
import { expect, test } from 'vitest'

const lint = new ESLint()
const filePath = 'apps/server/src/host-evaluation-fixture.ts'

test.each([
  ['eval("1 + 1")', 'no-eval'],
  ['new Function("return 2")', 'no-new-func'],
  ['setTimeout("1 + 1", 10)', 'no-implied-eval'],
  ['globalThis.setInterval(`1 + 1`, 10)', 'no-implied-eval'],
  ['window.setTimeout("1 + 1", 10)', 'no-implied-eval'],
  ['import "node:vm"', 'no-restricted-imports'],
  ['export { Script } from "vm"', 'no-restricted-imports'],
  ['void import("node:vm")', 'no-restricted-syntax'],
  ['void require("vm")', 'no-restricted-syntax'],
])('rejects direct host execution source %s', async (source, ruleId) => {
  const [result] = await lint.lintText(source, { filePath })
  expect(result?.messages).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId, severity: 2 })]))
})

test('allows the guest context and a callback timer', async () => {
  const source = `
    declare const guest: { evalCode: (source: string) => unknown }
    export function run(source: string) {
      setTimeout(() => { guest.evalCode(source) }, 10)
    }`
  const [result] = await lint.lintText(source, { filePath: 'packages/script-sandbox/src/guest-evaluation-fixture.ts' })
  expect(result?.messages).toEqual([])
})
