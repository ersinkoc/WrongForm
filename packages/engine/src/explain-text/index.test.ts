import { emptySchema } from '@wrongform/schema'
import type { FormSchema, Node, NodeId } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { parseExpression } from '../expr/parser.js'
import { explainExpression } from './index.js'

function field(id: NodeId, key: string, label?: Record<string, string>): Node {
  return { id, kind: 'field', type: 'sample/input', typeVersion: 1, props: {}, layout: { span: 12 }, key, ...(label && { label }) }
}

const nodes: Node[] = [
  field('nd_01', 'age', { en: 'Age', tr: 'Yaş' }),
  field('nd_02', 'person', { en: 'Person' }),
  field('nd_03', 'choices', { en: 'Choices', tr: 'Seçimler' }),
  field('nd_04', 'other', { en: 'Person' }),
  { id: 'nd_05', kind: 'section', type: 'sample/section', typeVersion: 1, props: {}, layout: { span: 12 }, children: ['nd_01'] },
  { id: 'nd_06', kind: 'repeat', type: 'sample/repeat', typeVersion: 1, props: { min: 0, max: 2 }, layout: { span: 12 }, children: ['nd_07'], key: 'rows' },
  field('nd_07', 'age', { en: 'Row age', tr: 'Satır yaşı' }),
  field('nd_08', 'consent'),
]
const base = emptySchema('en')
const schema: FormSchema = { ...base, settings: { ...base.settings, locales: ['en', 'tr'] }, pages: [{ id: 'pg_01', children: ['nd_05', 'nd_02', 'nd_03', 'nd_04', 'nd_06', 'nd_08'] }],
  nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }

function explain(source: string, locale: string) {
  const parsed = parseExpression(source)
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error))
  return explainExpression(parsed.data, schema, locale)
}

test.each([
  ['true', 'Always true.', 'Her zaman doğru.'],
  ['false', 'Always false.', 'Her zaman yanlış.'],
  ['age == 18', '“Age” equals 18.', '“Yaş” 18 değerine eşit.'],
  ['age != 18', '“Age” does not equal 18.', '“Yaş” 18 değerine eşit değil.'],
  ['age < -1.5', '“Age” is less than -1.5.', '“Yaş” -1,5 değerinden küçük.'],
  ['age <= 18', '“Age” is at most 18.', '“Yaş” en fazla 18.'],
  ['age > 18', '“Age” is greater than 18.', '“Yaş” 18 değerinden büyük.'],
  ['age >= 18', '“Age” is at least 18.', '“Yaş” en az 18.'],
  ["'first' in choices", '“Choices” contains "first".', '“Seçimler” "first" değerini içeriyor.'],
  ["'first' not in choices", '“Choices” does not contain "first".', '“Seçimler” "first" değerini içermiyor.'],
  ['age in [18, 21]', '“Age” is one of 18, 21.', '“Yaş” 18, 21 değerlerinden biri.'],
  ['age not in [-1.5, 0]', '“Age” matches none of -1.5, 0.', '“Yaş” -1,5, 0 değerlerinden hiçbiriyle eşleşmiyor.'],
  ['isEmpty(choices)', '“Choices” is empty.', '“Seçimler” boş.'],
  ['isFilled(choices)', '“Choices” is filled.', '“Seçimler” dolu.'],
  ['consent == true', '“consent” equals true.', '“consent” doğru değerine eşit.'],
  ['consent != false', '“consent” does not equal false.', '“consent” yanlış değerine eşit değil.'],
  ['person == "Onay"', '“Person” (person) equals "Onay".', '“Person” (person) "Onay" değerine eşit.'],
  ['other == "Onay"', '“Person” (other) equals "Onay".', '“Person” (other) "Onay" değerine eşit.'],
] as const)('explains %s in English and Turkish', (source, english, turkish) => {
  expect(explain(source, 'en')).toBe(english)
  expect(explain(source, 'tr-TR')).toBe(turkish)
})

test('renders nested groups, preserves case and escapes literal controls', () => {
  const source = String.raw`age >= 18 and not (other == "a\nＢ" or isEmpty(choices))`
  expect(explain(source, 'de')).toBe('“Age” is at least 18 and not (“Person” (other) equals "a\\nＢ" or “Choices” is empty).')
  expect(explain(source, 'tr')).toBe('“Yaş” en az 18 ve (“Person” (other) "a\\nＢ" değerine eşit veya “Seçimler” boş) koşulunun tersi.')
  expect(explain('(age >= 18 or age <= 5) and isEmpty(choices)', 'en')).toBe('(“Age” is at least 18 or “Age” is at most 5) and “Choices” is empty.')
})

test('returns no partial explanation for an unsupported expression', () => {
  for (const source of ['age + 1', 'age > max(1, 2)', 'isEmpty($item.age)', 'age >= 18 or sample.accepts(age)', 'age in [person, 18]', 'age in [null]', 'age in []']) {
    expect(explain(source, 'en')).toBeUndefined()
  }
})
