import type { createDesignEngine } from '@wrongform/renderer'
import { formBuilderPreviewPath, formResponseEditPath } from '../../router.js'
import { ScriptDocumentChanged } from './editor-recovery.js'

export interface ScriptDocumentScope {
  readonly formId: string
  readonly tenantId: string
  readonly responseId?: string
}

type ScriptSources = readonly { readonly name: string; readonly source: string }[]

export async function registerAdminDocumentScripts(registry: Parameters<typeof createDesignEngine>[1], { scripts, validatorScripts = [] }: {
  readonly scripts: ScriptSources
  readonly validatorScripts?: ScriptSources | undefined
}, scope: ScriptDocumentScope, signal: AbortSignal) {
  if (scripts.length === 0 && validatorScripts.length === 0) return registry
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

  const { createTenantExpressionFunctions, createTenantScriptEvaluator, createTenantValidators } = await import('@wrongform/script-sandbox')
  signal.throwIfAborted()
  const evaluate = await createTenantScriptEvaluator()
  signal.throwIfAborted()
  const functions = new Map(registry.functions)
  for (const [name, definition] of createTenantExpressionFunctions(scripts, evaluate)) {
    if (functions.has(name)) throw new Error('The publication has duplicate functions')
    functions.set(name, definition)
  }
  const validators = new Map(registry.validators)
  for (const [id, validator] of createTenantValidators(validatorScripts, evaluate)) {
    if (validators.has(id)) throw new Error('The publication has duplicate validators')
    validators.set(id, validator)
  }
  return { ...registry, functions, validators }
}
