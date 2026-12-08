import type { createDesignEngine } from '@wrongform/renderer'
import { formBuilderPreviewPath, formResponseEditPath } from '../../router.js'

export class ScriptDocumentChanged extends Error {}

export interface ScriptDocumentScope {
  readonly formId: string
  readonly tenantId: string
  readonly responseId?: string
}

export async function registerAdminDocumentFunctions(registry: Parameters<typeof createDesignEngine>[1],
  scripts: readonly { readonly name: string; readonly source: string }[], scope: ScriptDocumentScope, signal: AbortSignal) {
  if (!scripts.length) return registry
  const { formId, tenantId, responseId } = scope
  const authorized = (page: Document) => {
    const map = page.querySelector<HTMLScriptElement>('script[type="importmap"][data-wf-admin-wasm="authorized"]')
    return map?.dataset.wfEditorForm === formId && map.dataset.wfEditorTenant === encodeURIComponent(tenantId)
      && map.dataset.wfEditorSubmission === responseId
  }
  if (!authorized(document)) {
    if (!import.meta.env.DEV) throw new ScriptDocumentChanged()
    const path = responseId ? formResponseEditPath(formId, responseId) : formBuilderPreviewPath(formId)
    const proof = await fetch(path.replace('/admin/', '/admin/__editor-document/'), { headers: { Accept: 'text/html' }, signal, cache: 'no-store' })
    if (!proof.ok || !authorized(new DOMParser().parseFromString(await proof.text(), 'text/html'))) throw new ScriptDocumentChanged()
  }
  signal.throwIfAborted()

  const { createTenantExpressionFunctions, createTenantScriptEvaluator } = await import('@wrongform/script-sandbox')
  const selected = createTenantExpressionFunctions(scripts, await createTenantScriptEvaluator())
  const functions = new Map(registry.functions)
  for (const [name, definition] of selected) {
    if (functions.has(name)) throw new Error('The publication has duplicate functions')
    functions.set(name, definition)
  }
  return { ...registry, functions }
}
