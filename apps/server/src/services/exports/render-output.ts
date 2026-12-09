import { WfError } from '@wrongform/kernel'
import type { DatabasePools, ExportRow, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { storeCanonicalFile } from '../files/canonical-file.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { prepareExportSelection } from './response-selection.js'
import { applyExportRowHook } from './row-hook.js'
import { applyExportTransformer } from '../scripts/export-row-transformer.js'
import type { ExportTransformerLock } from '../scripts/export-row-transformer.js'
import { stageExport } from './staging.js'

type FormatKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
type ExportKernel = FormatKernel & Partial<Pick<WrongformKernel, 'hooks' | 'requests'>>
type Installations = Awaited<ReturnType<typeof effectivePluginInstallations>>
type SelectionInput = Parameters<typeof prepareExportSelection>[2]

export function resolveExportFormat(kernel: FormatKernel, installations: Installations, name: string) {
  const formats = 'exports-core'
  const installation = installations.get(formats)
  const format = kernel.registries.exports.get(`${formats}/${name}`)
  if (!format || !installation || !kernel.isCurrentPlugin?.(formats, installation.candidate)) {
    throw new WfError('plugin.unavailable', 'The export format is unavailable')
  }
  return format
}

interface ExportRenderInput extends SelectionInput {
  readonly format: string
  readonly storageKey: string
  readonly signal: AbortSignal
  readonly bom?: boolean
  readonly includeFiles?: boolean
  readonly transform?: ExportTransformerLock
  readonly installations?: Installations
}

class ReplicaExportInterrupted extends Error {}

export function renderResponseExport(database: Pick<DatabasePools, 'withTenant' | 'withTenantReplica'>, kernel: ExportKernel,
  storage: UploadStorageSelection, input: ExportRenderInput) {
  const { signal, tenantId, storageKey, locale } = input
  if (input.includeFiles && input.format !== 'zip') throw new WfError('validation.export_files', 'Choose ZIP to include attachments')
  let lastReported = -1
  async function render(tx: SqlExecutor, out: WritableStream<Uint8Array>) {
    const installations = input.installations ?? await effectivePluginInstallations(tx, tenantId)
    const format = resolveExportFormat(kernel, installations, input.format)
    let processedCount = 0
    const selection = await prepareExportSelection(tx, kernel, {
      ...input, installations, ...(input.includeFiles && { attachmentStorage: storage }),
      async onPage(count) {
        signal.throwIfAborted()
        processedCount = count
        if (count > lastReported) {
          await input.onPage?.(count)
          lastReported = count
        }
      },
    })
    const hooks = kernel.hooks
    const requestId = kernel.requests?.current()?.requestId
    const transformed = input.transform ? await applyExportTransformer(tx, tenantId, input.transform, locale, selection) : selection
    const output = hooks?.has('export.row') ? applyExportRowHook(transformed, hooks,
      new Set([...installations].flatMap(([id, entry]) => kernel.isCurrentPlugin?.(id, entry.candidate) ? [id] : [])),
      { ...input, ...(requestId && { requestId }) }) : transformed
    let rowCount = 0
    async function* countRows(): AsyncGenerator<ExportRow> {
      for await (const row of output.rows) {
        signal.throwIfAborted()
        rowCount++
        yield row
      }
    }
    await format.write({
      ...output, ...(selection.files && { files: selection.files }), rows: countRows(), locale, options: { bom: input.bom === true },
    }, out)
    return { rowCount, processedCount, mime: format.mime, extension: format.extension }
  }

  type Rendered = Awaited<ReturnType<typeof render>>
  function stage(read: (run: (sql: SqlExecutor) => Promise<Rendered>) => Promise<Rendered>) {
    return stageExport(signal, out => read(tx => render(tx, out)), async ({ body, size, result }) => {
      const sha256 = await storeCanonicalFile(storage.driver, { storageKey, size, mime: result.mime }, body)
      if ((await storage.driver.head(storageKey))?.size !== size) throw new Error('The complete export is unavailable in private storage')
      signal.throwIfAborted()
      return { ...result, size, sha256 }
    })
  }

  const stageOnPrimary = () => stage(run => database.withTenant(tenantId, run, { snapshot: true }))
  if (!database.withTenantReplica) return stageOnPrimary()
  return stage(async run => {
    const replica = await database.withTenantReplica?.(tenantId, run, { requireCurrent: true })
    if (!replica) throw new ReplicaExportInterrupted()
    return replica.value
  }).catch((error: unknown) => {
    if (error instanceof ReplicaExportInterrupted) return stageOnPrimary()
    throw error
  })
}
