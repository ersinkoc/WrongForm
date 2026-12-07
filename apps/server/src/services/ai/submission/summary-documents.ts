import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { digitizeDocxMaxBytes } from '@wrongform/builder-core/query'
import { fileRefSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { enabledFields, engineFields } from '../../builder-catalog/contributions.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { readVerifiedSourceBytes } from '../../files/verified-source.js'
import { readDigitizeDocxText } from '../digitize/docx-text.js'
import { readSubmissionPrivateSource } from './source.js'
import type { SubmissionDocumentScope } from './source.js'

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
type Source = Awaited<ReturnType<typeof readSubmissionPrivateSource>>
const maxFiles = 4

function invalidSources() {
  return new WfError('validation.ai_request', 'Select up to four readable text or DOCX attachments from the published summary fields')
}

export async function summaryDocumentSources(tx: SqlExecutor, scope: SubmissionDocumentScope,
  schema: FormSchema, values: Readonly<Record<string, unknown>>, registries: WrongformKernel['registries'], enabled: ReadonlySet<string>, lock = false) {
  const keys = schema.settings.ai?.summarize?.documentSources
  if (!keys?.length) return []
  const definitions = engineFields(enabledFields(registries, enabled))
  const fields = new Map([...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
    .flatMap(node => node.kind === 'field' ? [[node.key, node] as const] : []))
  const documents = new Map<string, Source>()
  for (const key of new Set(keys)) {
    const field = fields.get(key)
    const definition = field && definitions.get(field.type)
    if (!field || !definition || definition.version !== field.typeVersion || field.logic?.value !== undefined) throw invalidSources()
    const candidate = definition.propsSchema?.safeParse(field.props)
    if (candidate && !candidate.success) throw invalidSources()
    const type = typeof definition.exprType === 'function' ? definition.exprType(field.props) : definition.exprType
    if (type !== 'file' && (typeof type !== 'object' || type.kind !== 'list' || type.item !== 'file')) throw invalidSources()
    const value = values[key]
    const attachments: readonly unknown[] = Array.isArray(value) ? value : [value]
    for (const attachment of attachments) {
      const file = fileRefSchema.safeParse(attachment).data
      if (!file || (file.mime !== 'text/plain' && file.mime !== docx) || documents.has(file.fileId)) continue
      try {
        const source = await readSubmissionPrivateSource(tx, scope, key, file.fileId, lock)
        if (source.size > (source.mime === docx ? digitizeDocxMaxBytes : 32_768) || documents.size >= maxFiles) throw invalidSources()
        documents.set(source.fileId, source)
      } catch (error) {
        if (!(error instanceof WfError && error.code === 'documents.not_found')) throw error
      }
    }
  }
  return [...documents.values()]
}

export function sameSummaryDocumentSources(first: readonly Source[], second: readonly Source[]) {
  return first.length === second.length && first.every((file, index) => {
    const other = second[index]
    return other?.fileId === file.fileId && other.sha256 === file.sha256 && other.mime === file.mime && other.size === file.size &&
      other.adapter === file.adapter && other.storageKey === file.storageKey
  })
}

export async function readSummaryDocumentText(storage: UploadStorageSelection | undefined, sources: readonly Source[], signal: AbortSignal) {
  if (sources.length === 0) return []
  if (!storage) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
  const texts: string[] = []
  for (const source of sources) {
    const word = source.mime === docx
    const bytes = await readVerifiedSourceBytes(storage, source, signal, word ? 'DOCX' : 'text')
    let value: string
    try {
      value = word ? (await readDigitizeDocxText(bytes)).join('\n') : new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()
    } catch {
      throw invalidSources()
    }
    if (value.includes('\0')) throw invalidSources()
    if (value) texts.push(value)
  }
  return texts
}
