import { Err, Ok } from '@oxog/vld'
import { newId } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { MAX_DRAFT_OPS } from '../client/draft-protocol.js'
import { opSchema } from '../ops/schemas.js'
import type { Op, Transaction } from '../ops/types.js'
import { isRecord } from '../ops/validate.js'
import { collectTranslationSources } from './translation-sources.js'
import type { TranslationSource } from './translation-sources.js'
import { translationTextIssues } from './translation-text.js'

export interface ReviewedTranslation {
  readonly id: string
  readonly locale: string
  readonly text: string
}

type SourcePath = TranslationSource['path']
type Catalog = Parameters<typeof collectTranslationSources>[1]

function valueAt(value: unknown, path: SourcePath): unknown {
  for (const key of path) {
    if (Array.isArray(value) && typeof key === 'number' && Object.hasOwn(value, key)) {
      value = value[key]
    } else if (isRecord(value) && typeof key === 'string' && Object.hasOwn(value, key)) {
      value = value[key]
    } else {
      return undefined
    }
  }
  return value
}

function editablePath(path: SourcePath): SourcePath {
  if (path[0] === 'pages') return path
  if (path[0] === 'nodes') return path.slice(0, path[2] === 'props' ? 4 : 3)
  return path.slice(0, 2)
}

function writeValue(schema: FormSchema, path: SourcePath): Op | undefined {
  const value = valueAt(schema, path)
  const [scope, id, ...property] = path
  if (scope === 'pages' && typeof id === 'number') {
    return opSchema.safeParse({ kind: 'page.set', pageId: schema.pages[id]?.id, path: property, value }).data
  }
  if (scope === 'nodes') {
    return opSchema.safeParse({ kind: 'node.set', nodeId: id, path: property, value }).data
  }
  return opSchema.safeParse({ kind: 'form.set', path, value }).data
}

export function planTranslationOperations(schema: FormSchema, catalog: Catalog, selected: readonly ReviewedTranslation[]) {
  const sources = new Map(collectTranslationSources(schema, catalog).map(item => [item.id, item]))
  const locales = new Set(schema.settings.locales)
  locales.delete(schema.settings.defaultLocale)
  const draft = structuredClone(schema)
  const changedPaths = new Map<string, SourcePath>()
  const seen = new Set<string>()

  for (const { id, locale, text } of selected) {
    const source = sources.get(id)
    if (!source) return Err({ code: 'translation.unknown_source', id } as const)
    if (!locales.has(locale)) return Err({ code: 'translation.invalid_locale', id } as const)
    if (!text.trim() || text.length > 16_384) return Err({ code: 'translation.invalid_text', id } as const)
    const selection = JSON.stringify([id, locale])
    if (seen.has(selection)) return Err({ code: 'translation.duplicate', id } as const)
    seen.add(selection)
    const [issue] = translationTextIssues(source.source, text)
    if (issue) return Err({ code: issue, id })
    const target = valueAt(draft, source.path)
    if (!isRecord(target)) return Err({ code: 'translation.unknown_source', id } as const)
    if (target[locale] === text) continue
    target[locale] = text
    const path = editablePath(source.path)
    changedPaths.set(JSON.stringify(path), path)
  }

  if (changedPaths.size > MAX_DRAFT_OPS) return Err({ code: 'translation.too_many_operations' } as const)
  const operations: Op[] = []
  for (const path of changedPaths.values()) {
    const operation = writeValue(draft, path)
    if (!operation) return Err({ code: 'translation.invalid_operation' } as const)
    operations.push(operation)
  }
  return Ok(operations)
}

export function createTranslationTransaction(revision: number, operations: readonly Op[], label: string): Transaction {
  return { txId: newId('tx'), baseRev: revision, source: 'ai', label, ops: operations.map(op => ({ opId: newId('op'), op })) }
}
