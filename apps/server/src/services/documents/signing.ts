import type { DocumentSigningPolicy } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { runPublishedContribution } from '../respondent/published-contributions.js'
import { isDocumentPdf } from './pdf-bytes.js'

type SigningCatalog = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>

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
    return provider.sign(new Uint8Array(bytes), input, config.data, deadline)
  })
  if (!isDocumentPdf(result) || Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).equals(result)) {
    throw new WfError('document.invalid_output', 'Document signing did not produce updated PDF bytes')
  }
  return result
}
