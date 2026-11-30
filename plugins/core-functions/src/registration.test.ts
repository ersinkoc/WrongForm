import { standardFunctions } from '@wrongform/plugin-sdk'
import type { ExprFunctionDef } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import runtime from './runtime.js'
import server from './server.js'

test.each([['server', server], ['runtime', runtime]] as const)('%s registers the complete WFX catalog', (_, setup) => {
  const definitions: ExprFunctionDef[] = []
  setup({ functions: { register: definition => { definitions.push(definition) } } })

  expect(definitions).toEqual(standardFunctions)
  const names = definitions.map(definition => definition.name)
  expect(new Set(names).size).toBe(names.length)
  expect(names).toEqual(expect.arrayContaining(['upper', 'sum', 'label']))
})
