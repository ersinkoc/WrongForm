import { expect, test, vi } from 'vitest'
import { createSheetsRowClient } from './row-client.js'

const target = { spreadsheetId: 'fixture-spreadsheet', sheetId: 7, metadataId: 41, submissionId: 'sub_01HF7YAT00H2JB9MADD7CVFRYR' }
const accessToken = 'fixture-access-token'
const baseUrl = 'https://sheets.googleapis.com/v4/spreadsheets/' + target.spreadsheetId
const signal = AbortSignal.timeout(10_000)
const metadata = {
  metadataId: target.metadataId, metadataKey: 'wrongform.submission', metadataValue: target.submissionId, visibility: 'PROJECT',
  location: { locationType: 'ROW', dimensionRange: { sheetId: 7, dimension: 'ROWS', startIndex: 1, endIndex: 2 } },
}

function fixture() {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
  return { fetch, client: createSheetsRowClient({ fetch }) }
}

test('creates the first data row and matching metadata in one Sheets batch', async () => {
  const { fetch, client } = fixture()
  fetch.mockResolvedValueOnce(Response.json({}, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ spreadsheetId: target.spreadsheetId, replies: [{}, {}, { createDeveloperMetadata: { developerMetadata: metadata } }] }))
  await expect(client.write({ ...target, accessToken, cells: ['=SUM(A1:A5)', 125, false, null] }, signal)).resolves.toBeUndefined()
  expect(fetch).toHaveBeenNthCalledWith(1, baseUrl + '/developerMetadata/41', expect.objectContaining({ method: 'GET', redirect: 'error', signal }))
  const [url, options] = fetch.mock.calls[1] ?? expect.unreachable('Expected the atomic row batch')
  expect(url).toBe(baseUrl + ':batchUpdate')
  expect(new Headers(options?.headers).get('authorization')).toBe('Bearer ' + accessToken)
  expect(JSON.parse(String(options?.body))).toEqual({ requests: [
    { insertDimension: { range: metadata.location.dimensionRange, inheritFromBefore: false } },
    { updateCells: { start: { sheetId: 7, rowIndex: 1, columnIndex: 0 }, fields: 'userEnteredValue', rows: [{ values: [
      { userEnteredValue: { stringValue: target.submissionId } }, { userEnteredValue: { stringValue: '=SUM(A1:A5)' } },
      { userEnteredValue: { numberValue: 125 } }, { userEnteredValue: { boolValue: false } }, { userEnteredValue: { stringValue: '' } },
    ] }] } },
    { createDeveloperMetadata: { developerMetadata: { metadataId: 41, metadataKey: 'wrongform.submission', metadataValue: target.submissionId,
      visibility: 'PROJECT', location: { dimensionRange: metadata.location.dimensionRange } } } },
  ] })
})

test('recovers a lost create reply and a quota response by updating the identified row', async () => {
  const { fetch, client } = fixture()
  fetch.mockResolvedValueOnce(Response.json({}, { status: 404 })).mockRejectedValueOnce(new Error('private upstream details'))
    .mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(Response.json({ invalid: accessToken }, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ ...metadata, location: { ...metadata.location,
      dimensionRange: { ...metadata.location.dimensionRange, startIndex: 4, endIndex: 5 } } }))
    .mockResolvedValueOnce(Response.json({ spreadsheetId: target.spreadsheetId, totalUpdatedRows: 1 }))
  await expect(client.write({ ...target, accessToken, cells: ['first'] }, signal)).rejects.toMatchObject({
    message: 'Google Sheets row request failed', retryable: true,
  })
  await expect(client.write({ ...target, accessToken, cells: ['retry'] }, signal)).rejects.toMatchObject({ status: 429, retryable: true })
  await expect(client.write({ ...target, accessToken, cells: ['=A1', null] }, signal)).resolves.toBeUndefined()
  const writes = fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
  expect(writes.map(([url]) => url)).toEqual([
    baseUrl + ':batchUpdate', baseUrl + '/values:batchUpdateByDataFilter', baseUrl + '/values:batchUpdateByDataFilter',
  ])
  expect(JSON.parse(String(writes[2]?.[1]?.body))).toEqual({
    valueInputOption: 'RAW', data: [{ dataFilter: { developerMetadataLookup: {
      metadataId: 41, metadataKey: 'wrongform.submission', metadataValue: target.submissionId, visibility: 'PROJECT',
      locationType: 'ROW', metadataLocation: { sheetId: 7 }, locationMatchingStrategy: 'INTERSECTING',
    } },
      majorDimension: 'ROWS', values: [[target.submissionId, '=A1', '']] }],
  })
})

test('checks metadata again when a concurrent create reserved the row', async () => {
  const { fetch, client } = fixture()
  fetch.mockResolvedValueOnce(Response.json({}, { status: 404 })).mockResolvedValueOnce(Response.json({}, { status: 400 }))
    .mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(Response.json({ spreadsheetId: target.spreadsheetId, totalUpdatedRows: 1 }))
  await expect(client.write({ ...target, accessToken, cells: [true] }, signal)).resolves.toBeUndefined()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    baseUrl + '/developerMetadata/41', baseUrl + ':batchUpdate', baseUrl + '/developerMetadata/41', baseUrl + '/values:batchUpdateByDataFilter',
  ])
})

test.each([
  { ...metadata, metadataValue: 'another response' },
  { ...metadata, location: { ...metadata.location, dimensionRange: { ...metadata.location.dimensionRange, sheetId: 8 } } },
])('rejects a row identity outside the configured response and tab', async providerMetadata => {
  const { fetch, client } = fixture()
  fetch.mockResolvedValueOnce(Response.json(providerMetadata))
  await expect(client.write({ ...target, accessToken, cells: [true] }, signal)).rejects.toMatchObject({
    message: 'Google Sheets row identity does not match', retryable: false,
  })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('rejects a malformed batch reply before attempting a row update', async () => {
  const { fetch, client } = fixture()
  fetch.mockResolvedValueOnce(Response.json({}, { status: 404 })).mockResolvedValueOnce(Response.json(null))
  await expect(client.write({ ...target, accessToken, cells: [true] }, signal)).rejects.toMatchObject({
    message: 'Google Sheets returned an invalid row response', retryable: true,
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})
