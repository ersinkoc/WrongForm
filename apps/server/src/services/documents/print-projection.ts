import { v } from '@oxog/vld'
import type { EvaluationScope, ExprRecord, ExprValue } from '@wrongform/engine'
import { resolveText } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { formatPrintFieldText } from '@wrongform/renderer/print'
import type { PrintNode, PrintSelection } from '@wrongform/renderer/print'
import { engineFields } from '../builder-catalog/contributions.js'
import { createDocumentPrintFormatters, selectDocumentPrintContent } from './automatic-print.js'

type PrintField = Extract<PrintNode, { kind: 'field' }>
type PrintFormatters = ReturnType<typeof createDocumentPrintFormatters>
type PrintValue = Exclude<ReturnType<PrintFormatters['readFieldPrint']>, null | undefined>
type FieldDefinitions = Parameters<typeof createDocumentPrintFormatters>[1]

const printValue = v.json<ExprValue>()
interface ProjectedField {
  readonly label: string
  readonly value: PrintValue
  readonly type: PrintField['node']['type']
  readonly files: PrintField['files']
}

export function projectDocumentPrintScope(model: PrintModel, fieldDefinitions: FieldDefinitions,
  selection: PrintSelection = selectDocumentPrintContent(model, fieldDefinitions)) {
  const valueSchemas = engineFields(fieldDefinitions)
  const rowFields = new WeakMap<object, Map<string, ProjectedField>>()
  const label = (text?: PrintField['node']['label']) => text ? resolveText(text, model.form.locale, model.schema.settings.defaultLocale) : ''
  const { readFieldPrint, readFieldCells } = createDocumentPrintFormatters(model, fieldDefinitions)

  function project(nodes: readonly PrintNode[]) {
    const values = new Map<string, ExprValue>()
    const fields = new Map<string, ProjectedField>()
    function read(entries: readonly PrintNode[]) {
      for (const entry of entries) {
        switch (entry.kind) {
          case 'section':
            read(entry.children)
            break
          case 'repeat':
            values.set(entry.node.key, entry.rows.map(row => project(row.children).record))
            break
          case 'field': {
            const { node } = entry
            const fieldSchema = valueSchemas.get(node.type)
            const validated = entry.value == null || fieldSchema?.version !== node.typeVersion
              ? undefined : fieldSchema.valueSchema?.(node.props).safeParse(entry.value)
            if (validated?.success === false) break
            const parsed = printValue.safeParse(validated?.success ? validated.data : entry.value ?? null)
            if (!parsed.success) break
            const files = node.logic?.value === undefined ? entry.files : []
            const formatted = files.length ? undefined : readFieldPrint(node, parsed.data, entry.options)
            if (formatted === null) break
            const value = formatted ?? formatPrintFieldText({ ...entry, value: parsed.data }, label, readFieldCells)
            values.set(entry.node.key, parsed.data)
            if (value !== '' || model.options.showEmpty) fields.set(entry.node.key, {
              label: label(entry.node.print?.label) || label(entry.node.label) || entry.node.key, value, type: entry.node.type, files,
            })
            break
          }
          case 'display':
            break
        }
      }
    }
    read(nodes)
    const record: ExprRecord = Object.fromEntries(values)
    rowFields.set(record, fields)
    return { record, fields }
  }

  const root = project(selection.pages.flatMap(({ nodes }) => nodes))
  return {
    values: root.record,
    readField(key: string, scope: EvaluationScope) {
      const row = scope.context.item
      if (row !== null && typeof row === 'object') return rowFields.get(row)?.get(key)
      return root.fields.get(key)
    },
  }
}
