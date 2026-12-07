import { isDeepStrictEqual } from 'node:util'
import type { FieldNode, FormSchema, Op } from '@wrongform/builder-core'
import { evaluateExpression, parseExpression } from '@wrongform/engine'
import { emptySchema } from '@wrongform/kernel'
import { createBuilderAiLoop } from '../../src/services/ai/builder-loop.js'
import { evaluateProposal, summarizeCases } from './report.js'
import { createScriptedRegistry, recordedProposalStream } from './scripted.js'

const domains = [
  { id: 'delivery', locale: 'en', page: 'Delivery check', field: 'Delivery instructions', label: 'Arrival instructions', title: 'Delivery details' },
  { id: 'training', locale: 'tr', page: 'Eğitim kaydı', field: 'Katılımcı notu', label: 'Eğitim notu', title: 'Eğitim ayrıntıları' },
  { id: 'maintenance', locale: 'en', page: 'Maintenance request', field: 'Reported issue', label: 'Issue details', title: 'Maintenance details' },
  { id: 'expense', locale: 'tr', page: 'Masraf formu', field: 'Masraf açıklaması', label: 'Harcama nedeni', title: 'Harcama ayrıntıları' },
  { id: 'support', locale: 'en', page: 'Support request', field: 'Support notes', label: 'Notes for the support team', title: 'Request details' },
] as const
const pageId = 'pg_01'
const mainId = 'nd_01'
const approvalId = 'nd_02'
const changes = ['label', 'required', 'column', 'visibility', 'page-title', 'print-qr'] as const

type Domain = typeof domains[number]
type Edit = typeof changes[number]

function fixture(domain: Domain, change: Edit) {
  const { locale, page, field, label, title } = domain
  const english = locale === 'en'
  const approvalLabel = english ? 'Request approved' : 'Talep onaylandı'
  const root = emptySchema(locale)
  const details: FieldNode = { id: mainId, kind: 'field', type: 'core-fields/textarea', typeVersion: 1, key: 'details',
    props: {}, label: { [locale]: field }, layout: { span: 12 }, logic: { required: false } }
  const approved: FieldNode = { id: approvalId, kind: 'field', type: 'core-fields/checkbox', typeVersion: 1, key: 'approved',
    props: {}, label: { [locale]: approvalLabel }, layout: { span: 12 } }
  const schema: FormSchema = { ...root, pages: [{ id: pageId, title: { [locale]: page }, children: [approvalId, mainId] }],
    nodes: { [mainId]: details, [approvalId]: approved } }
  const update = (node: FieldNode): FormSchema => ({ ...schema, nodes: { ...schema.nodes, [mainId]: node } })
  const id = `edit-${domain.id}-${change}`
  const cases: Record<Edit, { prompt: string; op: Op; expected: FormSchema }> = {
    label: {
      prompt: english ? `Rename the field "${field}" to "${label}".` : `“${field}” alanının adını “${label}” olarak değiştir.`,
      op: { kind: 'node.set', nodeId: mainId, path: ['label', locale], value: label },
      expected: update({ ...details, label: { [locale]: label } }),
    },
    required: {
      prompt: english ? `Make the field "${field}" required.` : `“${field}” alanını zorunlu yap.`,
      op: { kind: 'node.set', nodeId: mainId, path: ['logic', 'required'], value: true },
      expected: update({ ...details, logic: { required: true } }),
    },
    column: {
      prompt: english ? `Give the field "${field}" half the row width, 6 of 12 columns.` : `“${field}” alanına satırın yarısını, 12 sütundan 6’sını ver.`,
      op: { kind: 'node.set', nodeId: mainId, path: ['layout', 'span'], value: 6 },
      expected: update({ ...details, layout: { span: 6 } }),
    },
    visibility: {
      prompt: english ? `Show "${field}" only while "${approvalLabel}" is checked.` : `“${field}” yalnız “${approvalLabel}” işaretliyken görünsün.`,
      op: { kind: 'node.set', nodeId: mainId, path: ['logic', 'visible'], value: 'approved == true' },
      expected: update({ ...details, logic: { required: false, visible: 'approved == true' } }),
    },
    'page-title': {
      prompt: english ? `Change the page title to "${title}".` : `Sayfa başlığını “${title}” olarak değiştir.`,
      op: { kind: 'page.set', pageId, path: ['title', locale], value: title },
      expected: { ...schema, pages: [{ id: pageId, title: { [locale]: title }, children: [approvalId, mainId] }] },
    },
    'print-qr': {
      prompt: root.print.showQr ? english ? 'Hide the QR code on the printed form.' : 'Basılı formda QR kodunu gizle.'
        : english ? 'Show the QR code on the printed form.' : 'Basılı formda QR kodunu göster.',
      op: { kind: 'form.set', path: ['print', 'showQr'], value: !root.print.showQr },
      expected: { ...schema, print: { ...schema.print, showQr: !root.print.showQr } },
    },
  }
  return { id, locale, schema, change, ...cases[change] }
}

const cases = domains.flatMap(domain => changes.map(change => fixture(domain, change)))
type EditCase = typeof cases[number]

function matchesVisibility(actual: boolean | string | undefined, locale: string) {
  if (typeof actual !== 'string') return false
  const condition = parseExpression(actual)
  if (!condition.success) return false
  return [true, false, null].every(approved => {
    const result = evaluateExpression(condition.data, { locale, values: { approved }, context: {}, functions: new Map() })
    return result.value === (approved === true) && result.diagnostics.length === 0
  })
}

export function compareEdit(preview: FormSchema, item: EditCase): readonly string[] {
  let normalized = preview
  if (item.change === 'visibility') {
    const current = preview.nodes[mainId]
    if (!current || !matchesVisibility(current.logic?.visible, item.locale)) return ['Visibility behavior']
    normalized = { ...preview, nodes: { ...preview.nodes, [mainId]: { ...current, logic: { ...current.logic, visible: 'approved == true' } } } }
  }
  return isDeepStrictEqual(normalized, item.expected) ? [] : ['Requested edit or preserved draft content']
}

export async function evaluateRecordedEdits() {
  const registries = createScriptedRegistry()
  return summarizeCases(await Promise.all(cases.map(item => {
    let attempts = 0
    const original = JSON.stringify(item.schema)
    const loop = createBuilderAiLoop({ registries, gateway: {
      async *chat() {
        const op = item.change === 'label' && attempts++ === 0 ? { kind: 'node.set', nodeId: mainId, path: ['layout', 'span'], value: -1 } : item.op
        yield* recordedProposalStream({ summary: item.prompt, ops: [op] })
      },
    } })
    const events = loop({ tenantId: 'builder-edit-eval', requestId: item.id }, {
      feature: 'builder.edit', instruction: item.prompt, locale: item.locale,
      enabled: new Set(['core-fields']), draft: { rev: 5, schema: item.schema },
    })
    return evaluateProposal(item.id, events, preview => JSON.stringify(item.schema) === original ? compareEdit(preview, item) : ['Original draft changed'])
  })))
}
