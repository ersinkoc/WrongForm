import { v } from '@oxog/vld'
import { createRegistryCatalog } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { prepareBuilderCatalog } from './builder-context.js'

test('uses enabled contribution versions, VLD descriptions, callable signatures and validator parameters', () => {
  const registries = createRegistryCatalog(() => new Set())
  const prototype = {
    name: 'channel', kind: 'field', version: 3, exprType: 'string',
    propsSchema: v.strictObject({ style: v.enum(['compact', 'expanded']), limit: v.number().int().positive() }),
    ai: { description: 'Select a contact channel', propsHint: 'Pick the presentation style.', examples: [{ prompt: 'example hidden' }] },
  }
  const disabled = { ...prototype, ai: { description: 'Disabled description' } }
  const callable = { name: 'test', callName: 'channel.accepts', signature: { params: [{ type: 'string' }], returns: 'boolean' } }
  const validate = { name: 'room', paramsSchema: v.strictObject({ max: v.number().int().min(2) }),
    ai: { description: 'Checks remaining room' } }
  const remote = { name: 'away', paramsSchema: v.strictObject({ region: v.string() }) }
  registries.fields.registerForReload('fixture', prototype)
  registries.fields.registerForReload('disabled', disabled)
  registries.functions.registerForReload('fixture', callable)
  registries.validators.registerForReload('fixture', validate)
  registries.remoteValidators.registerForReload('disabled', remote)
  const { text, registry } = prepareBuilderCatalog(registries, new Set(['fixture']))
  expect(text).toContain('fixture/channel')
  expect(text).toContain('version=3')
  expect(text).toContain('Select a contact channel')
  expect(text).toContain('Pick the presentation style.')
  expect(text).toContain('compact')
  expect(text).toContain('expanded')
  expect(text).toContain('channel.accepts')
  expect(text).toContain('"returns":"boolean"')
  expect(text).toContain('fixture/room')
  expect(text).toContain('Checks remaining room')
  expect(text).toContain('max')
  expect(text).not.toContain('Disabled')
  expect(text).not.toContain('disabled')
  expect(text).not.toContain('example hidden')
  expect(registry.fields.get('fixture/channel')?.version).toBe(3)
  expect([...registry.functions.keys()]).toEqual(['channel.accepts'])
  expect([...registry.validators?.keys() ?? []]).toEqual(['fixture/room'])
})
