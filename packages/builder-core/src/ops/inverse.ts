import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { NodeId, PageId } from '@wrongform/schema'
import { formPathSchema, nodePathSchema, pagePathSchema } from './schemas.js'
import type { Op, OpError } from './types.js'
import { isRecord } from './validate.js'

type Change = { readonly value: unknown } | { readonly value?: never }
interface Restore {
  readonly path: readonly string[]
  readonly previous: Change
}
interface PropertyEdit {
  readonly value: Readonly<Record<string, unknown>>
  readonly restore?: Restore
}

export function editProperty(root: Readonly<Record<string, unknown>>, path: readonly string[], change: Change): Result<PropertyEdit, OpError> {
  const setting = 'value' in change
  const parents: { readonly record: Readonly<Record<string, unknown>>; readonly key: string }[] = []
  let record = root
  let restore: Restore | undefined
  for (const [index, key] of path.entries()) {
    const present = Object.hasOwn(record, key)
    if (!present && !setting) return Ok({ value: root })
    const current = present ? record[key] : undefined
    parents.push({ record, key })
    if (index === path.length - 1) {
      if (present && setting && Object.is(change.value, current)) return Ok({ value: root })
      restore ??= { path, previous: present ? { value: current } : {} }
      break
    }
    if (present && !isRecord(current)) return Err({ code: 'invalid_value', path: path.slice(0, index + 1) })
    if (isRecord(current)) {
      record = current
    } else {
      restore ??= { path: path.slice(0, index + 1), previous: {} }
      record = {}
    }
  }

  let updated = root
  for (const [index, parent] of parents.toReversed().entries()) {
    const copy = { ...parent.record }
    if (index === 0 && !setting) delete copy[parent.key]
    else copy[parent.key] = index === 0 ? change.value : updated
    updated = copy
  }
  return Ok({ value: updated, ...(restore && { restore }) })
}

export function undoNodeProperty(nodeId: NodeId, restore: Restore): Op {
  const path = nodePathSchema.parse(restore.path)
  return 'value' in restore.previous ? { kind: 'node.set', nodeId, path, value: restore.previous.value } : { kind: 'node.unset', nodeId, path }
}

export function undoPageProperty(pageId: PageId, restore: Restore): Op {
  const path = pagePathSchema.parse(restore.path)
  return 'value' in restore.previous ? { kind: 'page.set', pageId, path, value: restore.previous.value } : { kind: 'page.unset', pageId, path }
}

export function undoFormProperty(restore: Restore): Op {
  const path = formPathSchema.parse(restore.path)
  return 'value' in restore.previous ? { kind: 'form.set', path, value: restore.previous.value } : { kind: 'form.unset', path }
}
