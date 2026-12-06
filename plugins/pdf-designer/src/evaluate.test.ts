import { standardFunctions } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import { designedTemplateSchema } from './model.js'

const base = {
  paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
  styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
  header: [], footer: [],
}
const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))

test('uses WFX Boolean conditions, nested repeat order and root value scope', () => {
  const values = {
    templateName: 'March',
    attendees: [
      { name: 'Aylin', tickets: [{ code: 'A-1', printed: true }, { code: 'A-2', printed: false }] },
      { name: 'Deniz', tickets: [{ code: 'D-1', printed: true }] },
    ],
  }
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'conditional', when: '"truthy but not Boolean"', children: [{ type: 'divider' }] },
    { type: 'repeat', source: { repeatKey: 'attendees' }, children: [
      { type: 'repeat', source: { repeatKey: 'tickets' }, children: [
        { type: 'conditional', when: '$item.printed', children: [{ type: 'heading', level: 2, content: { en: 'Ticket' } }] },
      ] },
    ] },
  ] })
  const evaluator = createDesignedTemplateEvaluator({ values, context: { submission: { number: '7' } }, locale: 'en', functions })
  const expanded = evaluator.expand(template)
  expect(expanded.body.map(row => row.kind)).toEqual(['block', 'block'])
  for (const [index, row] of expanded.body.entries()) {
    if (row.kind !== 'block') expect.unreachable('Expected a leaf block')
    expect(evaluator.evaluate('$parent.name', row.scope)).toBe(index === 0 ? 'Aylin' : 'Deniz')
    expect(evaluator.evaluate('$item.code', row.scope)).toBe(index === 0 ? 'A-1' : 'D-1')
    expect(evaluator.evaluate('$index', row.scope)).toBe(0)
    expect(evaluator.evaluate('templateName', row.scope)).toBe('March')
    expect(evaluator.evaluate('$submission.number', row.scope)).toBe('7')
    expect(evaluator.evaluate('private_value', row.scope)).toBeNull()
  }
})

test('applies WFX functions and bounds repeat expansion', () => {
  const evaluator = createDesignedTemplateEvaluator({ values: { rows: Array.from({ length: 2050 }, () => ({ amount: 2 })) },
    context: {}, locale: 'en', functions })
  expect(evaluator.evaluate('sum([1, 2, 3])')).toBe(6)
  expect(() => evaluator.evaluate('private_secret +')).toThrow('Invalid print expression')
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'repeat', source: { repeatKey: 'rows' }, children: [{ type: 'divider' }] },
  ] })
  expect(() => evaluator.expand(template)).toThrow('Print block expansion exceeds the limit')
})
