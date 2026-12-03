import { WfError } from '@wrongform/kernel'
import type { DatabasePools, ExportRow, SqlExecutor, StorageDriver, WrongformKernel } from '@wrongform/kernel'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { prepareExportSelection } from './response-selection.js'
import { stageExport } from './staging.js'

type ExportKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
type SelectionInput = Parameters<typeof prepareExportSelection>[2]

export async function resolveExportFormat(tx: SqlExecutor, kernel: ExportKernel, tenantId: string, name: string) {
  const formats = 'exports-core'
  const installation = (await effectivePluginInstallations(tx, tenantId)).get(formats)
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
}

export function renderResponseExport(database: Pick<DatabasePools, 'withTenant'>, kernel: ExportKernel, driver: StorageDriver, input: ExportRenderInput) {
  const { signal, tenantId, storageKey, locale } = input
  return stageExport(signal, out => database.withTenant(tenantId, async tx => {
    const format = await resolveExportFormat(tx, kernel, tenantId, input.format)
    let processedCount = 0
    const selection = await prepareExportSelection(tx, kernel, { ...input, async onPage(count) {
      signal.throwIfAborted()
      processedCount = count
      await input.onPage?.(count)
    } })
    let rowCount = 0
    async function* countRows(): AsyncGenerator<ExportRow> {
      for await (const row of selection.rows) {
        signal.throwIfAborted()
        rowCount++
        yield row
      }
    }
    await format.write({ ...selection, rows: countRows(), locale, options: { bom: input.bom === true } }, out)
    return { rowCount, processedCount, mime: format.mime, extension: format.extension }
  }, { snapshot: true }), async ({ body, size, result }) => {
    const sha256 = await storeCanonicalFile(driver, { storageKey, size, mime: result.mime }, body)
    if ((await driver.head(storageKey))?.size !== size) throw new Error('The complete export is unavailable in private storage')
    signal.throwIfAborted()
    return { ...result, size, sha256 }
  })
}
