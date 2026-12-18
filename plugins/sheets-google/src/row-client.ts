import { v } from '@oxog/vld'
import type { PluginNetContext } from '@wrongform/plugin-sdk'

const sheetApi = 'https://sheets.googleapis.com/v4/spreadsheets/'
const metadataKey = 'wrongform.submission'
const int32 = v.number().int().nonnegative().max(2_147_483_647)
const cell = v.union([v.string(), v.number().refine(Number.isFinite, 'Expected a finite cell value'), v.boolean(), v.null()])
const rowInput = v.strictObject({
  spreadsheetId: v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u),
  sheetId: int32,
  metadataId: int32.min(1),
  submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
  accessToken: v.string().max(8192).regex(/^[A-Za-z0-9_.~+/-]+=*$/u),
  cells: v.array(cell).max(18_277),
})
const metadataResponse = v.object({
  metadataId: int32, metadataKey: v.string(), metadataValue: v.string(), visibility: v.literal('PROJECT'),
  location: v.object({ locationType: v.literal('ROW'), dimensionRange: v.object({
    sheetId: int32, dimension: v.literal('ROWS'), startIndex: int32, endIndex: int32,
  }) }),
})
const creationResponse = v.object({
  spreadsheetId: v.string(),
  replies: v.tuple([v.object({}), v.object({}), v.object({
    createDeveloperMetadata: v.object({ developerMetadata: metadataResponse }),
  })]),
})
const updateResponse = v.object({ spreadsheetId: v.string(), totalUpdatedRows: v.literal(1) })
export type SheetsRowInput = v.infer<typeof rowInput>

export class SheetsRowError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message)
    this.name = 'SheetsRowError'
  }
}

function literalValue(value: string | number | boolean) {
  if (typeof value === 'number') return { numberValue: value }
  if (typeof value === 'boolean') return { boolValue: value }
  return { stringValue: value }
}

function invalidResponse(): never {
  throw new SheetsRowError('Google Sheets returned an invalid row response', true)
}

function verifyMetadata(value: unknown, row: SheetsRowInput) {
  const parsed = metadataResponse.safeParse(value)
  if (parsed.success) {
    const metadata = parsed.data
    const range = metadata.location.dimensionRange
    if (metadata.metadataId === row.metadataId && metadata.metadataKey === metadataKey &&
        metadata.metadataValue === row.submissionId && range.sheetId === row.sheetId &&
        range.startIndex >= 1 && range.endIndex === range.startIndex + 1) return
  }
  throw new SheetsRowError('Google Sheets row identity does not match', false)
}

export function createSheetsRowClient(net: PluginNetContext) {
  return {
    async write(input: SheetsRowInput, signal: AbortSignal): Promise<void> {
      const parsed = rowInput.safeParse(input)
      if (!parsed.success) throw new SheetsRowError('Invalid Google Sheets row input', false)
      const row = parsed.data
      const { spreadsheetId, sheetId, metadataId, submissionId, accessToken } = row
      const endpoint = sheetApi + spreadsheetId
      const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' }
      const values = [submissionId, ...row.cells.map(value => value ?? '')]

      async function request(path: string, body?: object): Promise<unknown> {
        signal.throwIfAborted()
        let response: Response
        try {
          response = await net.fetch(endpoint + path, { method: body ? 'POST' : 'GET', headers, signal, redirect: 'error',
            ...(body && { body: JSON.stringify(body) }) })
        } catch {
          signal.throwIfAborted()
          throw new SheetsRowError('Google Sheets row request failed', true)
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined)
          const { status } = response
          throw new SheetsRowError('Google Sheets rejected the row request', status === 408 || status === 429 || status >= 500, status)
        }
        try {
          return await response.json()
        } catch {
          signal.throwIfAborted()
          return invalidResponse()
        }
      }

      async function rowExists() {
        const found = await request('/developerMetadata/' + metadataId).catch((error: unknown) => {
          if (error instanceof SheetsRowError && error.status === 404) return undefined
          throw error
        })
        if (found === undefined) return false
        verifyMetadata(found, row)
        return true
      }

      if (!await rowExists()) {
        const range = { sheetId, dimension: 'ROWS', startIndex: 1, endIndex: 2 }
        try {
          const created = await request(':batchUpdate', { requests: [
            { insertDimension: { range, inheritFromBefore: false } },
            { updateCells: { start: { sheetId, rowIndex: range.startIndex, columnIndex: 0 }, fields: 'userEnteredValue',
              rows: [{ values: values.map(value => ({ userEnteredValue: literalValue(value) })) }] } },
            { createDeveloperMetadata: { developerMetadata: {
              metadataId, metadataKey, metadataValue: submissionId, visibility: 'PROJECT', location: { dimensionRange: range },
            } } },
          ] })
          const result = creationResponse.safeParse(created)
          if (!result.success || result.data.spreadsheetId !== spreadsheetId) return invalidResponse()
          verifyMetadata(result.data.replies[2].createDeveloperMetadata.developerMetadata, row)
          return
        } catch (error) {
          if (!(error instanceof SheetsRowError && (error.status === 400 || error.status === 409) && await rowExists())) throw error
        }
      }

      const updated = updateResponse.safeParse(await request('/values:batchUpdateByDataFilter', {
        valueInputOption: 'RAW',
        data: [{ dataFilter: { developerMetadataLookup: {
          metadataId, metadataKey, metadataValue: submissionId, visibility: 'PROJECT',
          locationType: 'ROW', metadataLocation: { sheetId }, locationMatchingStrategy: 'INTERSECTING',
        } }, majorDimension: 'ROWS', values: [values] }],
      }))
      if (!updated.success || updated.data.spreadsheetId !== spreadsheetId) return invalidResponse()
    },
  }
}
