import { expect, test } from '@playwright/test'
import { emptySchema, formSchema } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import fc from 'fast-check'
import { build } from 'vite'
import { evaluate } from './scenario.js'
import type { Scenario } from './scenario.js'

declare const WrongFormEngineTest: { evaluate: typeof evaluate }

const seed = 0x570f2026
const scenarioCount = 5_000
const batchSize = 200
const bases = { en: emptySchema('en'), tr: emptySchema('tr') }

function field(id: Node['id'], key: string, type: Node['type'], logic: Node['logic'] = {}): Node {
  return { id, key, kind: 'field', type, typeVersion: 1, layout: { span: 12 }, props: {}, logic }
}

const knobs = fc.integer({ min: -12, max: 12 })
const labels = fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom('  Işık ', 'İpek', 'Åsa', '🙂', ''))
const edits = fc.array(fc.oneof(
  fc.option(knobs, { nil: null }).map(value => ({ path: ['quantity'], value })),
  fc.boolean().map(value => ({ path: ['show_details'], value })),
  labels.map(value => ({ path: ['label'], value })),
  fc.integer({ min: 0, max: 3 }).map(value => ({ path: ['row_count'], value })),
  fc.tuple(fc.integer({ min: 0, max: 2 }), knobs).map(([row, value]) => ({ path: ['rows', row, 'cost'], value })),
), { minLength: 2, maxLength: 10 })

const scenarios = fc.record({
  start: knobs,
  factors: fc.array(knobs, { minLength: 1, maxLength: 5 }),
  minimum: knobs,
  rows: fc.integer({ min: 0, max: 3 }),
  locale: fc.constantFrom('en', 'tr'),
  timezone: fc.constantFrom('UTC', 'Europe/Istanbul', 'America/New_York', 'Pacific/Auckland'),
  now: fc.constantFrom('2026-01-01T00:15:00Z', '2026-03-08T06:59:59Z', '2026-11-01T06:00:01Z', '2028-02-29T23:59:00Z'),
  edits,
}).map(({ start, factors, minimum, rows, locale, timezone, now, edits }): Scenario => {
  const top = [
    field('nd_01', 'quantity', 'core-fields/number', { default: String(start) }),
    field('nd_02', 'show_details', 'core-fields/checkbox', { default: 'true' }),
    field('nd_03', 'label', 'core-fields/text', { visible: 'show_details', required: `quantity > ${minimum}` }),
    field('nd_04', 'normalized', 'core-fields/text', { value: 'upper(trim(label))', visible: 'show_details' }),
    field('nd_05', 'row_count', 'core-fields/number', { default: String(rows) }),
    {
      id: 'nd_06', key: 'rows', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1,
      layout: { span: 12 }, props: { min: 0, max: 3, count: 'row_count' }, children: ['nd_07', 'nd_08'],
    } satisfies Node,
    field('nd_09', 'local_date', 'core-fields/date', { value: '$today' }),
    ...factors.map((factor, index) => {
      const input = index === 0 ? 'quantity' : `computed${index - 1}`
      return field(`nd_1${index}`, `computed${index}`, 'core-fields/number', { value: `${input} * ${factor} + 1` })
    }),
  ]
  const nodes = [
    ...top,
    field('nd_07', 'cost', 'core-fields/number', { default: 'quantity' }),
    field('nd_08', 'adjusted', 'core-fields/number', { value: '$item.cost + $index' }),
  ]
  const schema: FormSchema = formSchema.parse({
    ...bases[locale],
    pages: [{ id: 'pg_01', children: top.map(node => node.id) }],
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    variables: [{ name: 'row_total', value: 'sum(map(rows, $item.adjusted))' }],
  })
  return { schema, context: { locale, timezone, now }, edits }
})

test('matches Node FormState across 5,000 generated forms and edit sequences', async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: 'packages/engine/test/scenario.ts', name: 'WrongFormEngineTest', formats: ['iife'] },
    },
  })
  const bundle = [output].flat().flatMap(result => 'output' in result ? result.output : [])
    .find(chunk => chunk.type === 'chunk' && chunk.isEntry)
  if (bundle?.type !== 'chunk') throw new Error('Missing browser test bundle')
  await page.addScriptTag({ content: bundle.code })
  const cases = fc.sample(scenarios, { seed, numRuns: scenarioCount })
  for (let offset = 0; offset < cases.length; offset += batchSize) {
    const batch = JSON.stringify(cases.slice(offset, offset + batchSize))
    const node = evaluate(batch)
    const browser = await page.evaluate(batch => WrongFormEngineTest.evaluate(batch), batch)
    expect(browser).toHaveLength(node.length)
    for (const [index, states] of node.entries()) {
      const browserStates = browser[index]
      if (browserStates?.length !== states.length) {
        expect(browserStates, `fast-check seed ${seed}, scenario ${offset + index}`).toHaveLength(states.length)
      }
      const mismatch = states.findIndex((state, step) => state !== browserStates?.[step])
      if (mismatch >= 0) {
        expect(browserStates?.[mismatch], `fast-check seed ${seed}, scenario ${offset + index}, snapshot ${mismatch}`)
          .toBe(states[mismatch])
      }
    }
  }
})
