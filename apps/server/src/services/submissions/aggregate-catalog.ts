import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, Text } from '@wrongform/builder-core'
import type { QueryField } from '@wrongform/builder-core/query'
import { choicePropsSchema, resolveText } from '@wrongform/kernel'
import type { enabledFields } from '../builder-catalog/contributions.js'
import { engineFields } from '../builder-catalog/contributions.js'
import { submissionQueryFields } from './query-fields.js'
import type { SubmissionQueryField } from './query-fields.js'

interface AggregateField {
  readonly column: SubmissionQueryField
  readonly choices?: ReadonlyMap<string, string>
}

export type SubmissionAggregateCatalog = ReadonlyMap<QueryField, AggregateField>

export interface SubmissionAggregateScope {
  readonly tenantId: string
  readonly formId: string
  readonly workspaceId: string
  readonly versionId: string | null
}

type Fields = ReturnType<typeof enabledFields>

export function submissionAggregateCatalog(schema: FormSchema | undefined, fields: Fields, locale: string): SubmissionAggregateCatalog {
  const available = submissionQueryFields(schema, engineFields(fields))
  const catalog = new Map<QueryField, AggregateField>()
  for (const field of ['createdAt', 'updatedAt'] as const) {
    const column = available.get(field)
    if (column) catalog.set(field, { column })
  }
  if (!schema) return catalog
  const defaultLocale = schema.settings.defaultLocale
  function labels(options: readonly { value: string; label: Text }[]) {
    return new Map(options.filter(option => option.value.length > 0).map(option =>
      [option.value, resolveText(option.label, locale, defaultLocale)]))
  }
  const status = available.get('status')
  if (status) catalog.set('status', { column: status, choices: labels(schema.settings.statuses.map(item => ({ value: item.key, label: item.label }))) })
  const definitions = new Map(fields.map(({ entry }) => [entry.fullName, entry]))
  for (const node of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (node.kind !== 'field' || node.sensitive || node.analytics?.exclude) continue
    const definition = definitions.get(node.type)
    if (!definition || ('pii' in definition && definition.pii === true)) continue
    const field = `values.${node.key}` as const
    const column = available.get(field)
    if (!column || column.storage !== 'value') continue
    if (column.kind === 'number' || column.kind === 'boolean' || column.kind === 'date' || column.kind === 'timestamp') {
      catalog.set(field, { column })
    } else if (column.kind === 'text') {
      const props = choicePropsSchema.safeParse({ options: node.props.options, optionsSource: node.props.optionsSource }).data
      if (props?.options?.length && (!props.optionsSource || props.optionsSource.kind === 'static')) {
        catalog.set(field, { column, choices: labels(props.options) })
      }
    }
  }
  return catalog
}
