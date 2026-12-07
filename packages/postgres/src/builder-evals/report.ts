import { isDeepStrictEqual } from 'node:util'
import { readdir, readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import type { BuilderAiEvent, FieldNode, FormSchema } from '@wrongform/builder-core'
import { parseExpression } from '@wrongform/engine'

const text = v.string().min(1)
const rule = v.union([v.boolean(), text])
const fieldType = v.enum(['text', 'textarea', 'email', 'number', 'date', 'checkbox', 'radio', 'rating'])
const field = v.strictObject({
  key: text,
  type: fieldType,
  label: v.union([text, v.record(text)]),
  required: rule.exactOptional(),
  visible: rule.exactOptional(),
  span: v.number().int().min(1).max(12).exactOptional(),
  props: v.record(v.json()).exactOptional(),
  options: v.array(text).min(1).exactOptional(),
})
const expectation = v.strictObject({
  pages: v.array(v.strictObject({
    title: text, fields: v.array(field).min(1), section: text.exactOptional(),
  })).min(1),
  locales: v.array(v.enum(['en', 'tr'])).min(1).exactOptional(),
  showQr: v.boolean().exactOptional(),
})
const fixtureSchema = v.strictObject({
  id: text, prompt: text, locale: v.enum(['en', 'tr']), mode: v.enum(['single', 'wizard']), expected: expectation,
  scriptedRetry: v.enum(['none', 'first', 'second', 'exhausted', 'mismatch']),
})
export type BuilderEvalCase = v.infer<typeof fixtureSchema>
export type ExpectedField = v.infer<typeof field>

export interface CaseResult {
  readonly id: string
  readonly attempts: number
  readonly result: 'matched' | 'expectation_missed' | 'rejected' | 'unavailable'
  readonly details?: readonly string[]
}

export async function loadCases(): Promise<readonly BuilderEvalCase[]> {
  const directory = new URL('../../../../apps/server/test/ai-evals/builder/', import.meta.url)
  const files = (await readdir(directory)).filter(name => name.endsWith('.json')).sort()
  const cases = await Promise.all(files.map(async name => {
    const raw: unknown = JSON.parse(await readFile(new URL(name, directory), 'utf8'))
    const fixture = fixtureSchema.parse(raw)
    if (name !== `${fixture.id}.json`) throw new Error(`Fixture ID does not match ${name}`)
    return fixture
  }))
  if (cases.length !== 30 || new Set(cases.map(item => item.id)).size !== 30) throw new Error('Expected 30 unique builder eval cases')
  return cases
}

function sameRule(expected: boolean | string, actual: boolean | string | undefined, defaultValue: boolean) {
  function ast(value: boolean | string) {
    if (typeof value === 'boolean') return { kind: 'literal', value }
    const result = parseExpression(value)
    return result.success ? result.data : undefined
  }
  const wanted = ast(expected)
  return wanted !== undefined && isDeepStrictEqual(wanted, ast(actual ?? defaultValue))
}

function compareField(actual: FieldNode | undefined, expected: ExpectedField, locale: string, failures: string[]) {
  const key = expected.key
  if (!actual) { failures.push(`${key}: field missing`); return }
  if (actual.type !== `core-fields/${expected.type}`) failures.push(`${key}: field type`)
  const labels = typeof expected.label === 'string' ? { [locale]: expected.label } : expected.label
  for (const [language, label] of Object.entries(labels)) {
    if (actual.label?.[language] !== label) failures.push(`${key}: ${language} label`)
  }
  if (expected.required !== undefined && !sameRule(expected.required, actual.logic?.required, false)) failures.push(`${key}: required rule`)
  if (expected.visible !== undefined && !sameRule(expected.visible, actual.logic?.visible, true)) failures.push(`${key}: visibility rule`)
  if (expected.span !== undefined && expected.span !== actual.layout.span) failures.push(`${key}: column span`)
  for (const [property, value] of Object.entries(expected.props ?? {})) {
    if (!isDeepStrictEqual(actual.props[property], value)) failures.push(`${key}: property ${property}`)
  }
  if (expected.options) {
    const options = actual.props.options
    const values = Array.isArray(options) ? options.map((option: unknown) =>
      typeof option === 'object' && option !== null && 'value' in option ? option.value : undefined) : []
    if (!isDeepStrictEqual(values, expected.options)) failures.push(`${key}: option values`)
  }
}

export function compareToCase(schema: FormSchema, fixture: BuilderEvalCase): readonly string[] {
  const { expected, locale, mode } = fixture
  const failures: string[] = []
  if (schema.settings.defaultLocale !== locale) failures.push('Default form language')
  if (schema.settings.mode !== mode) failures.push('Form navigation mode')
  if (schema.pages.length !== expected.pages.length) failures.push('Page count')
  if (expected.locales?.some(language => !schema.settings.locales.includes(language))) failures.push('Form languages')
  if (expected.showQr !== undefined && schema.print.showQr !== expected.showQr) failures.push('Printed QR setting')
  for (const [index, page] of expected.pages.entries()) {
    const found = schema.pages[index]
    if (found?.title?.[locale] !== page.title) failures.push(`Page ${index + 1}: title`)
    const children = found?.children.map(id => schema.nodes[id]) ?? []
    const section = page.section && children.find(node => node?.kind === 'section' && node.label?.[locale] === page.section)
    const expectedNodes = section && 'children' in section ? section.children.map(id => schema.nodes[id]) : children
    if (page.section && !section) failures.push(`Page ${index + 1}: section`)
    for (const field of page.fields) {
      const match = expectedNodes.find((node): node is FieldNode => node?.kind === 'field' && node.key === field.key)
      compareField(match, field, locale, failures)
    }
  }
  return failures
}

export async function evaluateProposal(id: string, events: AsyncIterable<BuilderAiEvent>,
  assess: (schema: FormSchema) => readonly string[]): Promise<CaseResult> {
  let attempts = 0
  let proposal: FormSchema | undefined
  try {
    for await (const event of events) {
      if (event.type === 'attempt') attempts = event.number
      if (event.type === 'proposal') proposal = event.preview
      if (event.type === 'error') {
        return { id, attempts, result: event.code === 'ai.proposal_invalid' ? 'rejected' : 'unavailable' }
      }
      if (event.type === 'done' && proposal) {
        const details = assess(proposal)
        return details.length ? { id, attempts, result: 'expectation_missed', details }
          : { id, attempts, result: 'matched' }
      }
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ai.proposal_invalid') {
      return { id, attempts, result: 'rejected' }
    }
  }
  return { id, attempts, result: 'unavailable' }
}

export function evaluateCase(fixture: BuilderEvalCase, events: AsyncIterable<BuilderAiEvent>) {
  return evaluateProposal(fixture.id, events, proposal => compareToCase(proposal, fixture))
}

export function summarizeCases(results: readonly CaseResult[]) {
  const first = results.filter(item => item.result === 'matched' && item.attempts === 1).length
  const withinThree = results.filter(item => item.result === 'matched' && item.attempts >= 1 && item.attempts <= 3).length
  const total = results.length
  return {
    total, first, withinThree,
    firstRate: total ? first / total : null,
    withinThreeRate: total ? withinThree / total : null,
    cases: results,
  }
}
