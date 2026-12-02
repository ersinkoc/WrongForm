import { expect, test } from 'vitest'
import { fileField } from './file.js'

test('shares the file selection limits with form value validation', () => {
  if (fileField.kind !== 'field') expect.unreachable('Expected an attachment field')
  const props = fileField.propsSchema.parse({ accept: ['.PDF', 'image/*'], maxFiles: 2, maxSizeMb: 1 })
  expect(props.accept).toEqual(['.pdf', 'image/*'])
  expect(fileField.propsSchema.toJSONSchema()).toMatchObject({
    properties: { accept: { type: 'array', 'x-wrongform-ui': 'string-list', items: { type: 'string' } } },
  })
  const validate = fileField.valueSchema(props)
  const pdf = { fileId: 'fil_01', name: 'Report.PDF', mime: 'application/octet-stream', size: 1_048_576 }
  const png = { fileId: 'fil_02', name: 'Photo', mime: 'image/png', size: 500 }
  expect(validate.safeParse([pdf, png]).success).toBe(true)
  expect(validate.safeParse([{ ...pdf, size: 1_048_577 }]).success).toBe(false)
  expect(validate.safeParse([{ ...pdf, name: 'notes.txt' }]).success).toBe(false)
  expect(validate.safeParse([pdf, png, pdf]).success).toBe(false)
  expect(fileField.propsSchema.safeParse({ accept: ['*.pdf'] }).success).toBe(false)
})
