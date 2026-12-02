import { v } from '@oxog/vld'
import { formValuesSchema } from '@wrongform/schema'

const scenario = v.strictObject({ name: v.string().trim().min(1).max(200), values: formValuesSchema })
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

export function previewScenarios(browser: BrowserStorage, scope: string): readonly PreviewScenario[] {
  const entries: PreviewScenario[] = []
  for (let index = 0; index < browser.length; index += 1) {
    const key = browser.key(index)
    if (!key?.startsWith(scope)) continue
    const entry = readScenario(browser.getItem(key))
    if (entry && key === `${scope}${encodeURIComponent(entry.name)}`) entries.push(entry)
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

export function savePreviewScenario(browser: BrowserStorage, scope: string, name: string, values: unknown): 'saved' | 'duplicate' | 'invalid' {
  const parsed = scenario.safeParse({ name, values })
  if (!parsed.success) return 'invalid'
  const key = `${scope}${encodeURIComponent(parsed.data.name)}`
  if (readScenario(browser.getItem(key))) return 'duplicate'
  browser.setItem(key, JSON.stringify(parsed.data))
  return 'saved'
}
