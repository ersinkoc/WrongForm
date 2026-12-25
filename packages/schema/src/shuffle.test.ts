import { expect, test } from 'vitest'
import { emptySchema } from './empty-schema.js'
import { shuffle, shuffleForm, shufflesForm } from './shuffle.js'
import type { FormSchema } from './types.js'
import { formSchema } from './validators.js'

const items = ['a', 'b', 'c', 'd', 'other']

test('gives the same order for the same seed and list', () => {
  const original = [...items]
  const first = shuffle(items, 'seed-1', 'options')
  expect(shuffle(items, 'seed-1', 'options')).toEqual(first)
  expect(items).toEqual(original)
  expect(first.toSorted()).toEqual(original.toSorted())
  const orders = (vary: (index: number) => string[]) => new Set(Array.from({ length: 50 }, (_, index) => vary(index).join())).size
  expect(orders(index => shuffle(items, `seed-${index}`, 'options'))).toBeGreaterThan(20)
  expect(orders(index => shuffle(items, 'seed-1', `list-${index}`))).toBeGreaterThan(20)
})

test('keeps pinned items in place', () => {
  for (let index = 0; index < 50; index += 1) {
    const order = shuffle(items, `seed-${index}`, 'options', item => item === 'other' || item === 'b')
    expect([order[1], order[4]]).toEqual(['b', 'other'])
  }
  expect(shuffle(items, 'seed', 'options', () => true)).toEqual(items)
  expect(shuffle([], 'seed', 'options')).toEqual([])
})

test('puts every item in every position about equally often', () => {
  const counts = new Map<string, number>()
  const rounds = 6_000
  for (let round = 0; round < rounds; round += 1) {
    shuffle(['a', 'b', 'c'], `session-${round}`, 'options').forEach((item, position) => {
      const key = `${item}${position}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    })
  }
  expect(counts.size).toBe(9)
  for (const count of counts.values()) expect(Math.abs(count - rounds / 3)).toBeLessThan(rounds * 0.04)
})

const options = ['a', 'b', 'c', 'd', 'e'].map(value => ({ value, label: { en: value } }))
const field = { kind: 'field', type: 'core-fields/radio', typeVersion: 1, layout: { span: 12 } } as const
const base = emptySchema('en')
const form: FormSchema = formSchema.parse({
  ...base, settings: { ...base.settings, mode: 'wizard', shufflePages: true },
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_04', 'nd_05'], shuffle: true, pinned: true },
    { id: 'pg_02', children: [] }, { id: 'pg_03', children: [] }, { id: 'pg_04', children: [] }],
  nodes: {
    nd_01: { kind: 'display', id: 'nd_01', type: 'core-display/heading', typeVersion: 1, props: {}, layout: { span: 12 } },
    nd_02: { ...field, id: 'nd_02', key: 'one', props: { shuffle: true, options: [...options, { value: 'other', label: { en: 'Other' }, pinned: true }] } },
    nd_03: { ...field, id: 'nd_03', key: 'two', props: { options } },
    nd_04: { ...field, id: 'nd_04', key: 'three', props: { shuffle: true, rows: options } },
    nd_05: { kind: 'section', id: 'nd_05', type: 'core-fields/section', typeVersion: 1, props: { shuffle: true }, layout: { span: 12 }, pinned: true,
      children: ['nd_06', 'nd_07', 'nd_08'] },
    ...Object.fromEntries(['nd_06', 'nd_07', 'nd_08'].map(id => [id, { ...field, id, key: `k${id}`, props: {} }])),
  },
})
const values = (schema: FormSchema, id: 'nd_02' | 'nd_03' | 'nd_04', list: string) =>
  (schema.nodes[id]?.props[list] as typeof options).map(option => option.value)

test('changes only the order of a form and keeps display content and pinned parts in place', () => {
  const seen = { pages: new Set<string>(), items: new Set<string>(), options: new Set<string>(), rows: new Set<string>(), section: new Set<string>() }
  const original = JSON.stringify(form)
  for (let index = 0; index < 40; index += 1) {
    const shown = shuffleForm(form, `session-${index}`)
    expect(shuffleForm(form, `session-${index}`)).toEqual(shown)
    expect(formSchema.safeParse(shown).success).toBe(true)
    expect(shown.pages.map(page => page.id).toSorted()).toEqual(form.pages.map(page => page.id))
    expect(shown.pages[0]?.id).toBe('pg_01')
    expect([shown.pages[0]?.children[0], shown.pages[0]?.children[4]]).toEqual(['nd_01', 'nd_05'])
    expect(values(shown, 'nd_02', 'options').at(-1)).toBe('other')
    expect(shown.nodes.nd_03).toEqual(form.nodes.nd_03)
    const section = shown.nodes.nd_05
    seen.pages.add(shown.pages.map(page => page.id).join())
    seen.items.add(shown.pages[0]?.children.join() ?? '')
    seen.options.add(values(shown, 'nd_02', 'options').join())
    seen.rows.add(values(shown, 'nd_04', 'rows').join())
    seen.section.add(section?.kind === 'section' ? section.children.join() : '')
  }
  expect(JSON.stringify(form)).toBe(original)
  expect([seen.pages.size, seen.items.size, seen.section.size]).toEqual([6, 6, 6])
  expect(seen.options.size).toBeGreaterThan(20)
  expect(seen.rows.size).toBeGreaterThan(20)
})

test('keeps the order that earlier respondents saw', () => {
  // A stored response shows its order again from the session id, so this result must never change.
  const shown = shuffleForm(form, 'rs_01J00000000000000000000000')
  expect(values(shown, 'nd_02', 'options').join()).toBe('b,c,d,e,a,other')
})

test('returns a form without random order as it is', () => {
  expect(shufflesForm(form)).toBe(true)
  const plain = { ...form, settings: { ...form.settings, shufflePages: false }, pages: form.pages.map(page => ({ ...page, shuffle: false })),
    nodes: Object.fromEntries(Object.entries(form.nodes).map(([id, node]) => [id, { ...node, props: {} }])) }
  expect(shufflesForm(plain)).toBe(false)
  expect(shuffleForm(plain, 'session')).toBe(plain)
})
