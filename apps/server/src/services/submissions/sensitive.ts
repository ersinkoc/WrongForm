import { nodesInScope } from '@wrongform/builder-core'
import { formValuesSchema, WfError } from '@wrongform/kernel'
import type { FormSchema, NodeId } from '@wrongform/builder-core'
import { v } from '@oxog/vld'

interface RepeatedFields { readonly children: Scope }
type Scope = ReadonlyMap<string, 'plain' | 'sensitive' | RepeatedFields>
type FormValues = v.infer<typeof formValuesSchema>
type Value = FormValues[string]
type Entry = [string, Value]
const rows = v.array(formValuesSchema)

function scopeFields(schema: FormSchema, roots: readonly NodeId[]): Scope {
  const keys = new Map<string, 'plain' | 'sensitive' | RepeatedFields>()
  for (const node of nodesInScope(schema.nodes, roots)) {
    if (node.kind === 'field') keys.set(node.key, node.sensitive ? 'sensitive' : 'plain')
    if (node.kind === 'repeat') keys.set(node.key, { children: scopeFields(schema, node.children) })
  }
  return keys
}

function partition(scope: Scope, values: FormValues): { plain: FormValues; sensitive: FormValues } {
  const plain: Entry[] = []
  const sensitive: Entry[] = []
  for (const [key, value] of Object.entries(values)) {
    const field = scope.get(key)
    if (field === 'plain') {
      plain.push([key, value])
      continue
    }
    if (typeof field !== 'object') {
      sensitive.push([key, value])
      continue
    }
    const items = rows.safeParse(value)
    if (!items.success) {
      sensitive.push([key, value])
      continue
    }
    const split = items.data.map(row => partition(field.children, row))
    plain.push([key, split.map(row => row.plain)])
    if (split.some(row => Object.keys(row.sensitive).length > 0)) sensitive.push([key, split.map(row => row.sensitive)])
  }
  return { plain: Object.fromEntries(plain), sensitive: Object.fromEntries(sensitive) }
}

function merge(scope: Scope, plain: FormValues, sensitive: FormValues): FormValues {
  const output = new Map(Object.entries(plain))
  for (const [key, protectedValue] of Object.entries(sensitive)) {
    const field = scope.get(key)
    if (typeof field !== 'object' || !output.has(key)) {
      output.set(key, protectedValue)
      continue
    }
    const visible = rows.safeParse(output.get(key))
    const hidden = rows.safeParse(protectedValue)
    if (!visible.success || !hidden.success || visible.data.length !== hidden.data.length) {
      throw new WfError('encryption.invalid_values', 'The protected response does not match its repeated fields')
    }
    output.set(key, visible.data.map((value, index) => {
      const row = hidden.data[index]
      if (!row) throw new WfError('encryption.invalid_values', 'A protected response row is missing')
      return merge(field.children, value, row)
    }))
  }
  return Object.fromEntries(output)
}

function mask(scope: Scope, sensitive: FormValues): FormValues {
  return Object.fromEntries(Object.entries(sensitive).map(([key, value]) => {
    const field = scope.get(key)
    if (typeof field === 'object') {
      const items = rows.safeParse(value)
      if (items.success) return [key, items.data.map(row => mask(field.children, row))]
    }
    return [key, '[encrypted]']
  }))
}

export function protectedResponseEventValues(schema: FormSchema, plain: FormValues, sensitive: FormValues): FormValues {
  const scope = scopeFields(schema, schema.pages.flatMap(page => page.children))
  return merge(scope, plain, mask(scope, sensitive))
}

export function partitionResponseValues(schema: FormSchema, values: FormValues) {
  return partition(scopeFields(schema, schema.pages.flatMap(page => page.children)), values)
}

function redact(scope: Scope, plain: FormValues, stored: FormValues, sealed: boolean): FormValues {
  const entries = new Map(Object.entries(plain))
  for (const [key, field] of scope) {
    if (field === 'sensitive' && (sealed || Object.hasOwn(stored, key))) entries.set(key, '••••')
    if (typeof field !== 'object') continue
    const publicRows = rows.safeParse(plain[key])
    const storedRows = rows.safeParse(stored[key])
    if (!publicRows.success || !storedRows.success) continue
    entries.set(key, publicRows.data.map((row, index) => redact(field.children, row, storedRows.data[index] ?? {}, sealed)))
  }
  return Object.fromEntries(entries)
}

export function redactResponseValues(schema: FormSchema, plain: FormValues, stored: FormValues, sealed: boolean): FormValues {
  return redact(scopeFields(schema, schema.pages.flatMap(page => page.children)), plain, stored, sealed)
}

export function mergeProtectedResponseValues(schema: FormSchema, plain: FormValues, sensitive: FormValues): FormValues {
  return merge(scopeFields(schema, schema.pages.flatMap(page => page.children)), plain, sensitive)
}
