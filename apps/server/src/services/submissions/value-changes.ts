import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, NodeId } from '@wrongform/builder-core'
import { canonicalJsonHash } from '../canonical-json.js'

const redacted = '[REDACTED]'
const empty: Readonly<Record<string, unknown>> = Object.freeze({})

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function changed(before: unknown, after: unknown) {
  return !Object.is(before, after) && canonicalJsonHash({ value: before }) !== canonicalJsonHash({ value: after })
}

export interface SubmissionValueChange { readonly key: string; readonly from: unknown; readonly to: unknown }

export function submissionValueChanges(schema: FormSchema, before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>) {
  const changes: SubmissionValueChange[] = []
  function compare(roots: readonly NodeId[], oldValues: Readonly<Record<string, unknown>>, newValues: Readonly<Record<string, unknown>>, parent: string) {
    for (const node of nodesInScope(schema.nodes, roots)) {
      if (node.kind !== 'field' && node.kind !== 'repeat') continue
      const key = parent + node.key
      const from = Object.hasOwn(oldValues, node.key) ? oldValues[node.key] ?? null : null
      const to = Object.hasOwn(newValues, node.key) ? newValues[node.key] ?? null : null
      if (node.kind === 'field') {
        if (changed(from, to)) changes.push(node.sensitive ? { key, from: redacted, to: redacted } : { key, from, to })
        continue
      }
      const oldItems: readonly unknown[] = Array.isArray(from) ? from : []
      const newItems: readonly unknown[] = Array.isArray(to) ? to : []
      if (oldItems.length !== newItems.length) changes.push({ key: key + '.$count', from: oldItems.length, to: newItems.length })
      for (let index = 0; index < Math.max(oldItems.length, newItems.length); index++) {
        const oldItem = oldItems[index]
        const newItem = newItems[index]
        compare(node.children, isRecord(oldItem) ? oldItem : empty, isRecord(newItem) ? newItem : empty, `${key}[${index + 1}].`)
      }
    }
  }
  compare(schema.pages.flatMap(page => page.children), before, after, '')
  return changes
}
