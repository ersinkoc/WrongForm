import { documentSigningProvidersSchema } from '@wrongform/builder-core/query'
import type { DocumentSigningPolicy } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { runPublishedContribution } from '../respondent/published-contributions.js'
import { isDocumentPdf } from './pdf-bytes.js'

type SigningCatalog = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>

export function createDocumentSigningProvidersRoute(kernel: SigningCatalog & Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/draft/signing-providers', method: 'get', operationId: 'listDocumentSigningProviders',
    summary: 'List enabled document signing providers', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'Document signing providers', schema: documentSigningProvidersSchema } },
    async handler({ params }) {
      const formId = formIdSchema.parse(params.id)
      const items = await withScope(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId)
        requireFormPermission(scope, 'documents:manage', draft.workspaceId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', draft.workspaceId)
        const enabled = await effectivePluginInstallations(authority, scope.tenantId)
        const current = [...enabled.values()].filter(item => kernel.isCurrentPlugin?.(item.id, item.candidate)).map(item => item.id)
        return kernel.registries.signingProviders.list({ pluginIds: current }).map(provider => provider.fullName).sort()
      })
      return jsonResponse({ items }, 200, privateFileHeaders)
    },
  }
}

export async function resolveDocumentSigner(tx: SqlExecutor, kernel: SigningCatalog, tenantId: string, policy: DocumentSigningPolicy) {
  const provider = kernel.registries.signingProviders.get(policy.provider)
  const installed = provider ? (await effectivePluginInstallations(tx, tenantId)).get(provider.pluginId) : undefined
  if (!provider || typeof provider.sign !== 'function' || typeof provider.configSchema?.safeParse !== 'function' ||
      !installed || !kernel.isCurrentPlugin?.(provider.pluginId, installed.candidate)) {
    throw new WfError('plugin.unavailable', 'The document signing provider is unavailable')
  }
  return { provider, installed }
}

type SigningSelection = Awaited<ReturnType<typeof resolveDocumentSigner>>

export async function requireCurrentDocumentSigner(tx: SqlExecutor, kernel: SigningCatalog, tenantId: string,
  policy: DocumentSigningPolicy, prepared: SigningSelection) {
  const selected = await resolveDocumentSigner(tx, kernel, tenantId, policy)
  if (selected.provider !== prepared.provider || selected.installed.candidate !== prepared.installed.candidate ||
      selected.installed.version !== prepared.installed.version) {
    throw new WfError('plugin.unavailable', 'The document signing provider changed during generation')
  }
}

export async function signDocumentBytes(configurations: Pick<WrongformKernel['configurations'], 'forTenant'>, tenantId: string, bytes: Uint8Array,
  policy: DocumentSigningPolicy, { provider }: SigningSelection, signal: AbortSignal) {
  if (!isDocumentPdf(bytes)) throw new WfError('document.invalid_output', 'Document generation returned invalid PDF bytes')
  const input = { reason: policy.reason, ...(policy.visible && { visible: policy.visible }) }
  const result = await runPublishedContribution(signal, 30_000, async deadline => {
    const config = provider.configSchema.safeParse(await configurations.forTenant(provider.pluginId, tenantId))
    if (!config.success) throw new WfError('plugin.unavailable', 'The document signing configuration is unavailable')
    deadline.throwIfAborted()
    try {
      return await provider.sign(new Uint8Array(bytes), input, config.data, deadline)
    } catch (error) {
      deadline.throwIfAborted()
      // Built plugin bundles may contain their own copy of the SDK error.
      if (error instanceof Error && error.name === 'SigningIdentityUnavailableError') {
        throw new WfError('document.signing_identity_unavailable', 'The document signing identity is unavailable')
      }
      throw error
    }
  })
  if (!isDocumentPdf(result) || Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).equals(result)) {
    throw new WfError('document.invalid_output', 'Document signing did not produce updated PDF bytes')
  }
  return result
}
