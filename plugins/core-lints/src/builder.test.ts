import type { BuilderLintContext, BuilderLintDef, FieldNode, FormSchema } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import setup from './builder.js'

const rules = new Map<string, BuilderLintDef>()
setup({ builderLints: { register: definition => { rules.set(definition.name, definition) } } })

type Node = FormSchema['nodes'][FieldNode['id']]
function text(n: number, patch: Partial<FieldNode> = {}): FieldNode {
  return { id: `nd_${n}`, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
    key: `field_${n}`, label: { en: `Field ${n}` }, ...patch }
}

function form(nodes: readonly Node[], pages: FormSchema['pages'] = [{ id: 'pg_first', children: nodes.map(node => node.id) }]): FormSchema {
  return {
    schemaVersion: 1, pages, nodes: Object.fromEntries(nodes.map(node => [node.id, node])), variables: [], plugins: {},
    settings: { defaultLocale: 'en', locales: ['en', 'tr'], mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
      antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  }
}

function check(rule: string, schema: FormSchema, context?: BuilderLintContext) {
  const definition = rules.get(rule)
  if (!definition) throw new Error(`Missing registered lint ${rule}`)
  return definition.run(schema, context)
}

test('registers the core checks and reports absent labels in the default language', () => {
  expect([...rules.keys()]).toEqual(['missing-label', 'duplicate-label', 'long-page', 'hidden-required', 'single-select-option', 'missing-consent', 'unrounded-money'])
  const hidden = text(2, { type: 'core-fields/hidden', label: {} })
  const schema = form([text(1, { label: { en: '  ', tr: 'Ad' } }), hidden, text(3), text(4, { label: {} })],
    [{ id: 'pg_first', children: ['nd_1', hidden.id, 'nd_3', 'nd_missing'] }])
  expect(check('missing-label', schema)).toEqual([
    { code: 'core-lints.missing-label', path: ['nodes', 'nd_1', 'label'], message: { en: 'Add a label for this field.', tr: 'Bu alana bir etiket ekleyin.' } },
  ])
  expect(check('missing-label', form([text(1), hidden]))).toEqual([])
})

test('finds duplicate labels within one page across nested containers', () => {
  const section: Node = { id: 'nd_section', kind: 'section', type: 'core-fields/section', typeVersion: 1,
    props: {}, layout: { span: 12 }, children: ['nd_2'] }
  const schema = form([section, text(1, { label: { en: 'Café name', tr: 'İlk ad' } }), text(2, { label: { en: ' CAFE\u0301\tNAME ' } }),
    text(3, { label: { en: 'Café name' } }), text(4, { label: { en: 'Other', tr: 'İlk ad' } })],
  [{ id: 'pg_first', children: ['nd_1', section.id, 'nd_4'] }, { id: 'pg_second', children: ['nd_3'] }])
  expect(check('duplicate-label', schema).map(issue => issue.path)).toEqual([['nodes', 'nd_2', 'label']])
})

test('counts each nested repeat field once, excluding hidden fields and duplicate edges', () => {
  const visible = Array.from({ length: 30 }, (_, index) => text(index))
  const hidden = text(30, { type: 'core-fields/hidden' })
  const repeat: Node = { id: 'nd_repeat', kind: 'repeat', key: 'rows', type: 'core-fields/repeat', typeVersion: 1,
    props: { min: 10, max: 30 }, layout: { span: 12 }, children: [...visible.map(field => field.id), 'nd_0', hidden.id, 'nd_repeat'] }
  const pages: FormSchema['pages'] = [{ id: 'pg_first', children: [repeat.id] }]
  expect(check('long-page', form([...visible, hidden, repeat], pages))).toEqual([])
  expect(check('long-page', form([...visible, hidden, repeat, text(31)], [{ id: 'pg_first', children: [repeat.id, 'nd_31'] }])))
    .toMatchObject([{ code: 'core-lints.long-page', path: ['pages', 0], params: { count: 31, recommended: 30 } }])
})

test('flags only fields that are always both hidden and required', () => {
  expect(check('hidden-required', form([
    text(1, { logic: { visible: '(false)', required: true } }), text(2, { logic: { visible: 'false', required: '(true)' } }),
    text(3, { logic: { visible: 'other', required: true } }), text(4, { logic: { visible: 'false', required: 'other' } }),
    text(5, { logic: { visible: 'false', required: false } }), text(6, { logic: { visible: 'false(' } }),
  ])).map(issue => issue.path)).toEqual([['nodes', 'nd_1', 'logic'], ['nodes', 'nd_2', 'logic']])
})

test('flags a standard dropdown only when one valid static choice is the entire selection', () => {
  const options = [{ value: 'blue', label: { en: 'Blue' } }]
  const select = (n: number, props: FieldNode['props']) => text(n, { type: 'core-fields/select', props })
  expect(check('single-select-option', form([
    select(1, { options }), select(2, { options, optionsSource: { kind: 'static' } }), select(3, { options, allowOther: true }),
    select(4, { options, optionsFilter: 'true' }), select(5, { options, optionsSource: { kind: 'dataset' } }),
    select(6, { options: [...options, { value: 'red', label: { en: 'Red' } }] }), select(7, { options: [{ value: 'blue' }] }),
    text(8, { props: { options } }), select(9, { options: [] }), select(10, { options: [{ value: '', label: { en: 'Empty key' } }] }),
  ])).map(issue => issue.path)).toEqual([['nodes', 'nd_1', 'props', 'options'], ['nodes', 'nd_2', 'props', 'options']])
})

test('points to the first reachable sensitive field when no usable consent is available', () => {
  const hiddenContact = text(1, { sensitive: true, logic: { visible: '(false)' } })
  const contact = text(2, { type: 'account/contact', typeVersion: 2 })
  const note = text(3, { sensitive: true })
  const consent = (patch: Partial<FieldNode> = {}) => text(4, { type: 'core-fields/checkbox', props: { text: { en: 'I agree to share my contact details.' } }, ...patch })
  const section: Node = { id: 'nd_section', kind: 'section', type: 'core-fields/section', typeVersion: 1,
    props: {}, layout: { span: 12 }, children: ['nd_4'], logic: { enabled: 'false' } }
  const context: BuilderLintContext = { isPii: (type, version) => type === 'account/contact' && version === 2 }

  expect(check('missing-consent', form([hiddenContact, contact, note]), context).map(issue => issue.path)).toEqual([['nodes', contact.id]])
  expect(check('missing-consent', form([hiddenContact, { ...contact, typeVersion: 1 }]), context)).toEqual([])
  expect(check('missing-consent', form([note]), undefined)).toHaveLength(1)
  expect(check('missing-consent', form([contact, consent({ props: { text: { tr: 'Onaylıyorum' } } })]), context)).toHaveLength(1)
  expect(check('missing-consent', form([contact, consent(), section], [{ id: 'pg_first', children: [contact.id, section.id] }]), context)).toHaveLength(1)
  expect(check('missing-consent', form([contact, consent({ logic: { readonly: true } })]), context)).toHaveLength(1)
  expect(check('missing-consent', form([contact, consent()], [
    { id: 'pg_first', children: [contact.id] }, { id: 'pg_hidden', visible: 'false', children: ['nd_4'] },
  ]), context)).toHaveLength(1)
  expect(check('missing-consent', form([contact, consent()]), context)).toEqual([])
})

test('asks for rounding only when valid money formulas leave fractional arithmetic unprotected', () => {
  const formula = (n: number, value: string, type: FieldNode['type'] = 'core-fields/computed', display = 'money') =>
    text(n, { type, props: { display }, logic: { value } })
  expect(check('unrounded-money', form([
    formula(1, 'amount(price) / 3'),
    formula(2, 'amount(price) * 0.1', 'core-fields/money'),
    formula(3, 'round(amount(price) / 3, 2)'),
    formula(4, 'money(amount(price) * 0.1, "EUR")'),
    formula(5, 'price'),
    formula(6, 'price /'),
    formula(7, 'price / 3', 'core-fields/computed', 'number'),
    formula(8, 'condition ? round(price / 3, 2) : price / 4'),
    formula(9, 'price + 10'),
  ])).map(issue => issue.path)).toEqual([1, 2, 8].map(n => ['nodes', `nd_${n}`, 'logic', 'value']))
})
