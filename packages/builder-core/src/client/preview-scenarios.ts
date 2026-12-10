import { v } from '@oxog/vld'
import { fileRefSchema, formValuesSchema } from '@wrongform/schema'
import type { FormSchema, FormValues, NodeId } from '@wrongform/schema'
import { nodesInScope } from './scope.js'

const scenario = v.strictObject({ name: v.string().trim().min(1).max(200), values: formValuesSchema })
const repeatRows = v.array(formValuesSchema)
export type PreviewScenario = v.infer<typeof scenario>

interface BrowserStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function previewScenarioScope(tenant: string, user: string, form: string): string {
  return `wrongform.preview/v1/${[tenant, user, form].map(encodeURIComponent).join('/')}/`
}

function readScenario(value: string | null): PreviewScenario | undefined {
  if (value === null) return
  try { return scenario.safeParse(JSON.parse(value)).data } catch { return }
}

function containsFileReference(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(containsFileReference)
  return fileRefSchema.safeParse(value).success || Object.values(value).some(containsFileReference)
}

export function previewScenarioValues(schema: FormSchema, values: FormValues): FormValues {
  function project(roots: readonly NodeId[], input: FormValues): FormValues {
    const output: [string, FormValues[string]][] = []
    for (const node of nodesInScope(schema.nodes, roots)) {
      if (node.kind === 'field' && !node.sensitive && node.logic?.value === undefined && Object.hasOwn(input, node.key)) {
        const value = input[node.key]
        if (value !== undefined && !containsFileReference(value)) output.push([node.key, value])
      } else if (node.kind === 'repeat' && Object.hasOwn(input, node.key)) {
        const rows = repeatRows.safeParse(input[node.key])
        if (rows.success) output.push([node.key, rows.data.map(row => project(node.children, row))])
      }
    }
    return Object.fromEntries(output)
  }
  return project(schema.pages.flatMap(page => page.children), values)
}

export function previewScenarios(browser: BrowserStorage, scope: string, schema: FormSchema): readonly PreviewScenario[] {
  const entries: PreviewScenario[] = []
  for (let index = 0; index < browser.length; index += 1) {
    const key = browser.key(index)
    if (!key?.startsWith(scope)) continue
    const entry = readScenario(browser.getItem(key))
    if (entry && key === `${scope}${encodeURIComponent(entry.name)}`) entries.push({ ...entry, values: previewScenarioValues(schema, entry.values) })
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

export function savePreviewScenario(browser: BrowserStorage, scope: string, schema: FormSchema, name: string, values: unknown): 'saved' | 'duplicate' | 'invalid' {
  const parsed = scenario.safeParse({ name, values })
  if (!parsed.success) return 'invalid'
  const key = `${scope}${encodeURIComponent(parsed.data.name)}`
  if (readScenario(browser.getItem(key))) return 'duplicate'
  browser.setItem(key, JSON.stringify({ ...parsed.data, values: previewScenarioValues(schema, parsed.data.values) }))
  return 'saved'
}
