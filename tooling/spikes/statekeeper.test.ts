import { createCommandStrategy, defineCommand } from '@oxog/statekeeper'
import { expect, test } from 'vitest'

function isRename(value: unknown): value is { from: string; to: string } {
  return typeof value === 'object' && value !== null
    && 'from' in value && typeof value.from === 'string'
    && 'to' in value && typeof value.to === 'string'
}

const rename = defineCommand<string[]>({
  name: 'rename',
  execute(state, operation) {
    if (!isRename(operation)) throw new TypeError('Expected a rename operation')
    return state.map(name => name === operation.from ? operation.to : name)
  },
  undo(state, operation) {
    if (!isRename(operation)) throw new TypeError('Expected a rename operation')
    return state.map(name => name === operation.to ? operation.from : name)
  },
})

test('a command entry applies the inverse operation to current state', () => {
  const strategy = createCommandStrategy<string[]>()
  strategy.registerCommand(rename)
  const initial = ['old', 'unrelated']
  const operation = { from: 'old', to: 'new' }
  const edited = strategy.execute(rename, operation, initial)
  const entry = strategy.createCommandEntry(rename, operation, edited, initial)
  const current = [...edited, 'remote addition']

  expect(edited).toEqual(['new', 'unrelated'])
  expect(initial).toEqual(['old', 'unrelated'])
  const undone = strategy.applyUndo(entry, current)
  expect(undone).toEqual(['old', 'unrelated', 'remote addition'])
  expect(strategy.applyRedo(entry, undone)).toEqual(current)
})

test('a separate strategy instance cannot reuse a command from another instance', () => {
  const strategy = createCommandStrategy<string[]>()
  expect(strategy.getCommand('rename')).toBeUndefined()
})
