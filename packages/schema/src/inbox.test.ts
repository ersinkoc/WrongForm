import { expect, test } from 'vitest'
import { emptySchema } from './empty-schema.js'
import { newId } from './ids.js'
import { createDocumentTemplateSchema, createSubmissionCorrectionSchema, documentTemplateDetailSchema, draftPrintPreviewInput, updateDocumentTemplateSchema, patchSavedViewSchema, responseExportRequestSchema, responseExportsPageSchema, respondentEditContextSchema, savedViewsPageSchema, submissionDetailSchema, submissionsPageSchema } from './inbox.js'

const formId = newId('frm')
const versionId = newId('fv')
const id = newId('sub')
const at = '2026-03-16T12:15:00Z'
const summary = { id, formId, versionId, version: 1, number: 2, status: 'new', createdAt: at, updatedAt: at,
  assigneeId: null, tags: [], respondentEmail: null }
const schema = emptySchema('tr')

test('validates inbox columns, publication and paginated event data', () => {
  const listed = {
    form: { id: formId, title: 'Talepler', workspaceId: newId('ws'), statuses: schema.settings.statuses }, fields: [{ field: 'status', kind: 'text' }], nextCursor: null, latestNumber: 2,
    items: [{ ...summary, meta: { locale: 'tr', country: null, source: 'web', device: null }, cells: {}, truncatedColumns: [] }],
  }
  expect(submissionsPageSchema.parse(listed)).toEqual(listed)
  const detail = { ...summary, values: { title: 'Yeni talep' }, meta: { source: 'web' },
    publication: { id: versionId, version: 1, schema, pluginLock: {} },
    events: [{ id: newId('evt'), type: 'created', actor: { type: 'system' }, data: {}, createdAt: at }], nextEventCursor: null,
    files: [{ fileId: newId('fil'), name: 'Report.pdf', mime: 'application/pdf', status: 'quarantined', size: 56 }] }
  expect(submissionDetailSchema.parse(detail)).toEqual(detail)
  expect(submissionDetailSchema.safeParse({ ...detail, files: [{ ...detail.files[0], status: 'uploading' }] }).success).toBe(false)
  const payment = { amountMinor: 1200, currency: 'EUR', status: 'partially_refunded', refundedMinor: 500,
    refunds: [{ refundId: newId('prf'), status: 'succeeded', amountMinor: 500, createdAt: at }] }
  expect(submissionDetailSchema.parse({ ...detail, payment }).payment).toEqual(payment)
  expect(submissionDetailSchema.safeParse({ ...detail, payment: { ...payment, providerId: 'private' } }).success).toBe(false)
})

test('validates saved view revisions and permits explicit empty column selection', () => {
  const view = { id: newId('svw'), formId, name: 'My requests', visibility: 'personal', query: { columns: [] },
    revision: 1, createdAt: at, updatedAt: at }
  expect(savedViewsPageSchema.parse({ items: [view], nextCursor: null })).toEqual({ items: [view], nextCursor: null })
  expect(patchSavedViewSchema.safeParse({}).success).toBe(false)
  expect(patchSavedViewSchema.parse({ visibility: 'shared' })).toEqual({ visibility: 'shared' })
})

test('validates export data choices and decodes the status history receipt', () => {
  const request = { ids: [id], filter: { field: 'status', op: 'eq', value: 'new' }, format: 'zip', repeat: 'tables', includeFiles: true }
  expect(responseExportRequestSchema.parse(request)).toEqual(request)
  expect(responseExportRequestSchema.safeParse({ ...request, format: 'csv' }).success).toBe(false)
  expect(responseExportRequestSchema.safeParse({ format: 'xlsx', includeFiles: true }).success).toBe(false)
  expect(responseExportRequestSchema.safeParse({ format: 'json', ids: [id, id] }).success).toBe(false)
  const receipt = { id: newId('exp'), formId, format: 'zip', status: 'ready', processedCount: 1, rowCount: 1, failureCode: null,
    createdAt: at, completedAt: at, expiresAt: '2026-03-23T12:15:00Z' }
  const page = { items: [receipt], nextCursor: null, formats: ['zip'] }
  expect(responseExportsPageSchema.parse(page)).toEqual(page)
  expect(responseExportsPageSchema.safeParse({ ...page, items: [{ ...receipt, status: 'active' }] }).success).toBe(false)
})

test('accepts qualified remote validators in a response editing context', () => {
  const context = {
    form: { id: formId, title: 'Request', version: 1, versionId, schema },
    session: { id: 'response-session', nowAnchor: at, locale: 'tr', timezone: 'UTC' },
    lockedKeys: [], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [], values: {}, expiresAt: at,
  }
  expect(respondentEditContextSchema.parse(context)).toEqual(context)
  const extended = { ...context, remoteValidators: ['test-plugin/eligible'] }
  expect(respondentEditContextSchema.parse(extended)).toEqual(extended)
  expect(respondentEditContextSchema.safeParse({ ...context, remoteValidators: ['unqualified'] }).success).toBe(false)
})


test('validates a correction note and accepts distinct published field keys or all fields', () => {
  expect(createSubmissionCorrectionSchema.parse({ note: '  Check the date  ', fieldKeys: ['start_date'] }))
    .toEqual({ note: 'Check the date', fieldKeys: ['start_date'] })
  expect(createSubmissionCorrectionSchema.parse({ note: 'Check the answer', fieldKeys: null }).fieldKeys).toBeNull()
  for (const candidate of [{ note: ' ', fieldKeys: null }, { note: 'Revise', fieldKeys: [] },
    { note: 'Revise', fieldKeys: ['key', 'key'] }, { note: 'Revise', fieldKeys: ['group.child'] },
    { note: 'Revise', fieldKeys: null, recipient: 'different@example.test' }]) {
    expect(createSubmissionCorrectionSchema.safeParse(candidate).success).toBe(false)
  }
})


test('validates versioned PDF template payloads and preserves JSON definitions', () => {
  const definition = { paper: 'A4', body: [{ type: 'text', content: { tr: 'Belge' } }] }
  expect(createDocumentTemplateSchema.parse({ formId, name: '  Tasarım  ', definition })).toEqual({ formId, name: 'Tasarım', definition })
  expect(createDocumentTemplateSchema.safeParse({ name: ' ', definition }).success).toBe(false)
  expect(updateDocumentTemplateSchema.safeParse({ name: 'Tasarım', definition: [] }).success).toBe(false)
  expect(updateDocumentTemplateSchema.safeParse({ name: 'Tasarım', definition, version: 3 }).success).toBe(false)
  const detail = { id: newId('dt'), formId: null, name: 'Tasarım', kind: 'designed', version: 2, definition }
  expect(documentTemplateDetailSchema.parse(detail)).toEqual(detail)
  expect(documentTemplateDetailSchema.safeParse({ ...detail, version: 0 }).success).toBe(false)
  expect(draftPrintPreviewInput.parse({ rev: 2, sampleValues: { name: 'Deniz' }, definition }))
    .toEqual({ rev: 2, sampleValues: { name: 'Deniz' }, definition })
  expect(draftPrintPreviewInput.safeParse({ rev: 2, definition: 'unsupported' }).success).toBe(false)
})
