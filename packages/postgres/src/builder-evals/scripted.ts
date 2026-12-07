import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { AiChunk } from '@wrongform/kernel'
import { createBuilderAiLoop } from '@wrongform/server'
import type { BuilderEvalCase, ExpectedField } from './report.js'
import { evaluateCase, summarizeCases } from './report.js'

const pluginId = 'core-fields'
const pageId = 'pg_01'
const enabled = new Set([pluginId])
const option = v.strictObject({ value: v.string(), label: v.record(v.string()) })
const fieldDefinitions = [
  ['text', 'string'], ['textarea', 'string'], ['email', 'string'], ['number', 'number'],
  ['date', 'date'], ['checkbox', 'boolean'], ['radio', 'string'], ['rating', 'number'],
] as const

const labels: Readonly<Record<(typeof fieldDefinitions)[number][0], { en: string; tr: string }>> = {
  text: { en: 'Short text', tr: 'Kısa metin' }, textarea: { en: 'Long text', tr: 'Uzun metin' },
  email: { en: 'Email address', tr: 'E-posta adresi' }, number: { en: 'Number', tr: 'Sayı' },
  date: { en: 'Date', tr: 'Tarih' }, checkbox: { en: 'Checkbox', tr: 'Onay kutusu' },
  radio: { en: 'Single choice', tr: 'Tek seçenek' }, rating: { en: 'Rating', tr: 'Derecelendirme' },
}

export function createScriptedRegistry() {
  const registries = createRegistryCatalog(() => enabled)
  for (const [name, exprType] of fieldDefinitions) {
    const propsSchema = name === 'radio' ? v.strictObject({ options: v.array(option).min(1) })
      : name === 'rating' ? v.strictObject({ max: v.number().int().min(3).max(10) }) : v.strictObject({})
    const contribution = { kind: 'field', name, version: 1, propsSchema, exprType, label: labels[name], ai: { description: name } }
    registries.fields.registerForReload(pluginId, contribution)
  }
  const section = { kind: 'section', name: 'section', version: 1, propsSchema: v.strictObject({}),
    exprType: 'record', ai: { description: 'Group of fields' } }
  registries.fields.registerForReload(pluginId, section)
  return registries
}

function proposedField(field: ExpectedField, locale: string, wrongLabel: boolean) {
  const label = typeof field.label === 'string' ? { [locale]: field.label } : field.label
  return {
    id: `$new:${field.key}`, key: field.key, kind: 'field', type: `${pluginId}/${field.type}`, typeVersion: 1,
    label: wrongLabel ? { ...label, [locale]: 'Altered answer' } : label,
    layout: { span: field.span ?? 12 },
    props: { ...field.props, ...(field.options && { options: field.options.map(value => ({ value, label: { [locale]: value } })) }) },
    logic: { ...(field.required !== undefined && { required: field.required }), ...(field.visible !== undefined && { visible: field.visible }) },
  }
}

function scriptedProposal(fixture: BuilderEvalCase) {
  const ops: object[] = []
  const { expected, locale } = fixture
  const extraLanguages = expected.locales?.filter(language => language !== locale) ?? []
  for (const language of extraLanguages) ops.push({ kind: 'form.locale.add', locale: language })
  for (const [i, page] of expected.pages.entries()) {
    const id = i === 0 ? pageId : `$new:page_${i}`
    const title = { [locale]: page.title }
    if (i === 0) ops.push({ kind: 'page.set', pageId: id, path: ['title'], value: title })
    else ops.push({ kind: 'page.insert', index: i, page: { id, title, children: [] } })
    if (page.section) ops.push({ kind: 'node.insert', parent: { page: id }, descendants: [], index: 0,
      node: { id: `$new:section_${i}`, kind: 'section', type: `${pluginId}/section`, typeVersion: 1,
        label: { [locale]: page.section }, props: {}, layout: { span: 12 }, children: [] } })
    const parent = page.section ? { node: `$new:section_${i}` } : { page: id }
    for (const [index, field] of page.fields.entries()) {
      ops.push({ kind: 'node.insert', parent, index, descendants: [],
        node: proposedField(field, locale, fixture.scriptedRetry === 'mismatch' && i === 0 && index === 0) })
    }
  }
  if (expected.showQr !== undefined) ops.push({ kind: 'form.set', path: ['print', 'showQr'], value: expected.showQr })
  return { summary: 'Create a synthetic evaluation form', ops }
}

export function recordedProposalStream(value: object): AiChunk[] {
  const json = JSON.stringify(value)
  const middle = Math.floor(json.length / 2)
  return [
    { type: 'toolCall', id: 'fixture-call', name: 'propose_changes', inputDelta: json.slice(0, middle) },
    { type: 'toolCall', id: 'fixture-call', inputDelta: json.slice(middle) },
    { type: 'done' },
  ]
}

export async function evaluateScripted(cases: readonly BuilderEvalCase[]) {
  const registries = createScriptedRegistry()
  const bad = { summary: 'Invalid scripted operation', ops: [{ kind: 'node.insert', index: -1 }] }
  const results = await Promise.all(cases.map(async fixture => {
    let calls = 0
    const loop = createBuilderAiLoop({ registries, gateway: {
      async *chat() {
        calls++
        const wait = fixture.scriptedRetry === 'first' && calls === 1 || fixture.scriptedRetry === 'second' && calls < 3
        yield* recordedProposalStream(wait || fixture.scriptedRetry === 'exhausted' ? bad : scriptedProposal(fixture))
      },
    } })
    const schema = emptySchema(fixture.locale)
    return evaluateCase(fixture, loop({ tenantId: 'builder-eval', requestId: fixture.id }, {
      feature: 'builder.generate', instruction: fixture.prompt, locale: fixture.locale, enabled,
      draft: { rev: 0, schema: { ...schema, settings: { ...schema.settings, mode: fixture.mode },
        pages: [{ id: pageId, children: [] }] } },
    }))
  }))
  return summarizeCases(results)
}
