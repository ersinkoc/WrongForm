import type { createDesignEngine } from '@wrongform/renderer'
import { formBuilderPreviewPath } from '../../router.js'

export class PreviewDocumentChanged extends Error {}

export async function registerAdminPreviewFunctions(registry: Parameters<typeof createDesignEngine>[1],
  scripts: readonly { readonly name: string; readonly source: string }[], formId: string, tenantId: string, signal: AbortSignal) {
  if (!scripts.length) return registry
  const authorized = (page: Document) => {
    const map = page.querySelector<HTMLScriptElement>('script[type="importmap"][data-wf-admin-wasm="authorized"]')
    return map?.dataset.wfEditorForm === formId && map.dataset.wfEditorTenant === encodeURIComponent(tenantId)
  }
  if (!authorized(document)) {
    if (!import.meta.env.DEV) throw new PreviewDocumentChanged()
    const path = formBuilderPreviewPath(formId).replace('/admin/', '/admin/__editor-document/')
    const response = await fetch(path, { headers: { Accept: 'text/html' }, signal, cache: 'no-store' })
    if (!response.ok || !authorized(new DOMParser().parseFromString(await response.text(), 'text/html'))) throw new PreviewDocumentChanged()
  }
  signal.throwIfAborted()

  const { createTenantExpressionFunctions, createTenantScriptEvaluator } = await import('@wrongform/script-sandbox')
  const selected = createTenantExpressionFunctions(scripts, await createTenantScriptEvaluator())
  const functions = new Map(registry.functions)
  for (const [name, definition] of selected) {
    if (functions.has(name)) throw new Error('The preview has duplicate functions')
    functions.set(name, definition)
  }
  return { ...registry, functions }
}
