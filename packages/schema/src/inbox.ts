import { v } from '@oxog/vld'
import { conditionSchema, queryFieldSchema, querySchema, querySelectionShape } from './query.js'
import type { Cond } from './query.js'
import { latestSubmissionNumberSchema } from './response-notice.js'
import { dataKeySchema, formSchema, formSettingsSchema, formValuesSchema, localeSchema, nodeTypeSchema, pluginIdSchema, tenantScriptIdSchema, textSchema } from './validators.js'

const formIdSchema = v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u)
const versionIdSchema = v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const fileIdSchema = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const queryKinds = ['number', 'text', 'email', 'boolean', 'date', 'timestamp', 'tags', 'textList', 'json'] as const
export type QueryKind = (typeof queryKinds)[number]

export const submissionIdSchema = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
export const submissionBatchLimit = 200
export const submissionIdsSchema = v.array(submissionIdSchema).min(1).max(submissionBatchLimit)
  .refine(items => new Set(items).size === items.length, 'Choose distinct responses.')
export const submissionSummarySchema = v.strictObject({
  id: submissionIdSchema, formId: formIdSchema, versionId: versionIdSchema,
  version: v.number().int().positive(), number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  status: v.string(), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
  assigneeId: v.string().nullable(), tags: v.array(v.string()), respondentEmail: v.string().nullable(),
  meta: v.strictObject({ locale: v.string().nullable(), country: v.string().nullable(), device: v.string().nullable(), source: v.string().nullable(),
    timeLimit: v.string().nullable().exactOptional() }),
})
export const submissionQueryFieldSchema = v.strictObject({
  field: queryFieldSchema, kind: v.enum(queryKinds), label: textSchema.exactOptional(),
  options: v.array(v.strictObject({ value: v.string(), label: textSchema })).exactOptional(),
})
export const defaultSubmissionColumns = ['number', 'status', 'createdAt', 'respondentEmail'] as const
const recordedPaymentStates = ['authorized', 'captured', 'partially_refunded', 'refunded'] as const
export const inboxPaymentStatusSchema = v.enum(['none', ...recordedPaymentStates])
export type InboxPaymentStatus = v.infer<typeof inboxPaymentStatusSchema>
export const submissionListItemSchema = v.strictObject({
  ...submissionSummarySchema.shape,
  cells: v.record(v.string(), v.unknown()), truncatedColumns: v.array(queryFieldSchema),
  paymentStatus: inboxPaymentStatusSchema.exactOptional(),
})
export const inboxWorkflowStatusSchema = v.enum(['running', 'waiting', 'completed', 'cancelled', 'failed'])
export const inboxWorkflowStepSchema = v.string().regex(/^wfl_[0-9A-HJKMNP-TV-Z]{26}:st_[A-Za-z0-9_]{1,64}$/u)
const inboxWorkflowOption = v.strictObject({ key: inboxWorkflowStepSchema, name: textSchema, workflow: v.string() })
export interface WorkflowInboxFilter {
  readonly status?: v.infer<typeof inboxWorkflowStatusSchema>
  readonly step?: string
}

export const submissionsPageSchema = v.strictObject({
  workflowSteps: v.array(inboxWorkflowOption).exactOptional(),
  hasPayments: v.boolean().exactOptional(),
  items: v.array(submissionListItemSchema), nextCursor: v.string().nullable(), fields: v.array(submissionQueryFieldSchema),
  latestNumber: latestSubmissionNumberSchema,
  form: v.strictObject({
    id: formIdSchema, title: v.string(), workspaceId: v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u),
    statuses: formSettingsSchema.shape.statuses,
  }),
})


export const submissionEventIdSchema = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
export const submissionAssigneeIdSchema = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const createSubmissionNoteSchema = v.strictObject({
  text: v.string().trim().min(1).max(4_000).refine(value => !value.includes('\0'), 'Enter a valid note.'),
  mentionUserIds: v.array(submissionAssigneeIdSchema).max(10).exactOptional(),
})
export const submissionNoteReceiptSchema = v.strictObject({ id: submissionEventIdSchema, createdAt: v.iso.datetime() })
export type CreateSubmissionNote = v.infer<typeof createSubmissionNoteSchema>
export type SubmissionNoteReceipt = v.infer<typeof submissionNoteReceiptSchema>
const responseRecord = v.record(v.string(), v.unknown())
export const submissionEventSchema = v.strictObject({
  id: submissionEventIdSchema, type: v.string(), actor: responseRecord, data: responseRecord, createdAt: v.iso.datetime(),
})
export const submissionAttachmentSchema = v.strictObject({
  fileId: fileIdSchema, name: v.string(), mime: v.string(), size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: v.enum(['clean', 'quarantined', 'rejected']),
})
const publication = v.strictObject({
  id: versionIdSchema, version: v.number().int().positive(), schema: formSchema, pluginLock: v.record(pluginIdSchema, v.string().min(1)),
})
const paymentAmount = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const paymentRefundIdSchema = v.string().regex(/^prf_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const paymentRefundReceiptSchema = v.strictObject({
  refundId: paymentRefundIdSchema, amountMinor: paymentAmount.positive(), currency: v.string().regex(/^[A-Z]{3}$/u),
  status: v.enum(['pending', 'succeeded', 'failed']),
})
export type PaymentRefundReceipt = v.infer<typeof paymentRefundReceiptSchema>
export const submissionPaymentSchema = v.strictObject({
  amountMinor: paymentRefundReceiptSchema.shape.amountMinor, currency: paymentRefundReceiptSchema.shape.currency,
  status: v.enum(recordedPaymentStates),
  refundedMinor: paymentAmount,
  refunds: v.array(v.strictObject({
    refundId: paymentRefundIdSchema, amountMinor: paymentAmount.positive(),
    status: v.enum(['reserved', 'pending', 'succeeded', 'failed']), createdAt: v.iso.datetime(),
    canCheck: v.literal(true).exactOptional(),
  })).max(20),
})
export type SubmissionPayment = v.infer<typeof submissionPaymentSchema>

export const submissionDetailSchema = submissionSummarySchema.extend({
  values: responseRecord, meta: responseRecord, publication, files: v.array(submissionAttachmentSchema),
  sensitiveValuesHidden: v.boolean().exactOptional(), payment: submissionPaymentSchema.exactOptional(),
  shuffleSeed: v.string().exactOptional(),
  events: v.array(submissionEventSchema), nextEventCursor: v.string().nullable(),
})

export type SubmissionSummary = v.infer<typeof submissionSummarySchema>
export type SubmissionListItem = v.infer<typeof submissionListItemSchema>
export const responseDocumentIdSchema = v.string().regex(/^doc_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const responseDocumentSchema = v.strictObject({
  id: responseDocumentIdSchema, submissionId: submissionIdSchema, templateName: v.string(), templateVersion: v.number().int().positive(),
  createdAt: v.iso.datetime(), revokedAt: v.iso.datetime().nullable(), downloadable: v.boolean(),
})
export const responseDocumentsPageSchema = v.strictObject({ items: v.array(responseDocumentSchema), nextCursor: v.string().nullable(),
  generationAvailable: v.boolean().default(false), revocationAvailable: v.boolean().default(false) })
export const responseDocumentLinkSchema = v.strictObject({ url: v.string().regex(/^\/api\/v1\/documents\/doc_[0-9A-HJKMNP-TV-Z]{26}\/download\?/u),
  expiresAt: v.iso.datetime() })
export const documentRevocationInputSchema = v.strictObject({ reason: v.enum(['incorrect', 'superseded', 'duplicate', 'other']) })
export const documentRevocationSchema = v.strictObject({ id: responseDocumentIdSchema, revokedAt: v.iso.datetime() })
export type ResponseDocument = v.infer<typeof responseDocumentSchema>
export type DocumentRevocationInput = v.infer<typeof documentRevocationInputSchema>
export const documentRenderAcceptedSchema = v.strictObject({ id: responseDocumentIdSchema, status: v.literal('queued') })
export const respondentReceiptDocumentSchema = v.discriminatedUnion('status', [
  v.strictObject({ status: v.literal('queued') }),
  v.strictObject({ status: v.literal('failed') }),
  v.strictObject({ status: v.literal('ready'), url: v.string(), expiresAt: v.iso.datetime(), filename: v.string() }),
])
export type RespondentReceiptDocument = v.infer<typeof respondentReceiptDocumentSchema>
export const documentRenderFailureCodeSchema = v.literal('signing_identity_unavailable')
export const documentRenderStatusSchema = v.strictObject({
  id: responseDocumentIdSchema, status: v.enum(['queued', 'ready', 'failed']),
  failureCode: documentRenderFailureCodeSchema.exactOptional(),
})
export type DocumentRenderStatus = v.infer<typeof documentRenderStatusSchema>

const documentTemplateDefinition = v.record(v.json<unknown>())
const draftPrintRevision = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
export const draftPrintPreviewInput = v.strictObject({
  rev: draftPrintRevision,
  locale: localeSchema.exactOptional(),
  sampleValues: formValuesSchema.exactOptional(),
  definition: documentTemplateDefinition.exactOptional(),
  layout: v.literal('overlay').exactOptional(),
  submissionId: submissionIdSchema.exactOptional(),
}).refine(input => input.layout === undefined || input.definition !== undefined, 'Provide a definition for the PDF overlay.')
  .refine(input => input.submissionId === undefined || (input.definition !== undefined && input.sampleValues === undefined),
  'Use a design definition and choose either a saved response or sample values.')
export const draftPrintPreviewResult = v.strictObject({
  rev: draftPrintRevision,
  pages: v.array(v.strictObject({
    page: v.number().int().min(1).max(50),
    widthPt: v.number().positive(),
    heightPt: v.number().positive(),
    png: v.string().base64(),
  })).min(1).max(50),
})
export const responseDocumentPreviewSchema = draftPrintPreviewResult.pick({ pages: true })
export type DraftPrintPreview = v.infer<typeof draftPrintPreviewResult>
export type DraftPrintPreviewInput = v.infer<typeof draftPrintPreviewInput>

export const documentTemplateIdSchema = v.string().regex(/^dt_[0-9A-HJKMNP-TV-Z]{26}$/u)

export const documentBatchLimit = 1_000
export const documentBatchIdSchema = v.string().regex(/^dbt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const documentBatchCount = v.number().int().min(0).max(documentBatchLimit)
const documentBatchSelection = v.strictObject({
  formId: formIdSchema, merge: v.boolean(),
  submissionIds: v.array(submissionIdSchema).min(1).max(documentBatchLimit)
    .refine(ids => new Set(ids).size === ids.length, 'Choose distinct responses.').exactOptional(),
  filter: conditionSchema.exactOptional(), templateId: documentTemplateIdSchema.exactOptional(),
})
export const documentBatchInputSchema: v.Schema<v.infer<typeof documentBatchSelection>, unknown, unknown> = documentBatchSelection
  .refine(input => (input.submissionIds === undefined) !== (input.filter === undefined), 'Choose response IDs or a filter.')
const documentBatchSummary = { id: documentBatchIdSchema, total: documentBatchCount.min(1) }
export const documentBatchAcceptedSchema = v.strictObject({ ...documentBatchSummary, status: v.literal('queued') })
export const documentBatchStatusSchema = v.strictObject({
  ...documentBatchSummary, formId: formIdSchema, status: v.enum(['queued', 'ready', 'failed']), completed: documentBatchCount,
})
export const documentBatchLinkSchema = v.strictObject({
  url: v.string().regex(/^\/api\/v1\/document-batches\/dbt_[0-9A-HJKMNP-TV-Z]{26}\/download\?/u), expiresAt: v.iso.datetime(),
})
export type DocumentBatchInput = v.infer<typeof documentBatchInputSchema>
export type DocumentBatchStatus = v.infer<typeof documentBatchStatusSchema>

export const documentPdfElementSchema = v.strictObject({
  name: v.string().regex(/^[a-z][a-z0-9-]{0,62}\/[a-z][a-z0-9-]{0,62}$/u), pluginId: pluginIdSchema,
  label: textSchema, icon: v.string(), defaultProps: documentTemplateDefinition,
})
export const documentPdfElementsSchema = v.strictObject({ items: v.array(documentPdfElementSchema) })
export type DocumentPdfElement = v.infer<typeof documentPdfElementSchema>

export const documentPdfSourceMaxBytes = 20 * 1024 ** 2
export const documentPdfSourceSchema = v.strictObject({
  fileId: fileIdSchema, name: v.string().min(1), mime: v.literal('application/pdf'),
  size: v.number().int().positive().max(documentPdfSourceMaxBytes), status: v.enum(['clean', 'quarantined', 'rejected']),
})
export const digitizeImageMaxPages = 10
export const privateImageMaxBytes = 8 * 1024 ** 2
export const digitizeImageSource = documentPdfSourceSchema.omit({ mime: true, size: true }).extend({
  mime: v.enum(['image/png', 'image/jpeg', 'image/webp']), size: v.number().int().positive().max(privateImageMaxBytes),
})
export const digitizeDocxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const digitizeDocxMaxBytes = 8 * 1024 ** 2
export const digitizeDocxSource = documentPdfSourceSchema.omit({ mime: true, size: true }).extend({
  mime: v.literal(digitizeDocxMime), size: v.number().int().positive().max(digitizeDocxMaxBytes),
})
export const documentPdfSourcesSchema = v.strictObject({ items: v.array(documentPdfSourceSchema), nextCursor: v.string().nullable() })
const physicalPoints = v.number().finite().positive()
export const documentPdfInspectionSchema = v.strictObject({
  pages: v.array(v.strictObject({
    index: v.number().int().min(0).max(49), widthPt: physicalPoints, heightPt: physicalPoints,
  })).min(1).max(50),
  fields: v.array(v.strictObject({
    name: v.string().min(1).max(512), kind: v.enum(['text', 'checkbox', 'choice', 'unsupported']), readOnly: v.boolean(),
    options: v.array(v.string().max(512)).max(100).exactOptional(), suggestedKey: dataKeySchema.exactOptional(),
  })).max(500),
})
type DocumentPdfInspection = v.infer<typeof documentPdfInspectionSchema>
const nullablePdfInspection: v.Schema<DocumentPdfInspection | null, unknown, unknown> = documentPdfInspectionSchema.nullable()
export const documentPdfSourceDetailsSchema = documentPdfSourceSchema.extend({ inspection: nullablePdfInspection })

export const digitizedOverlayAvailability = v.strictObject({ available: v.boolean() })
const physicalLength = v.number().finite().positive()
export const digitizedOverlayDraft = v.strictObject({
  source: documentPdfSourceSchema,
  placements: v.array(v.strictObject({
    id: v.string().min(1).max(128), page: v.number().int().min(0).max(19),
    rect: v.strictObject({ xPt: v.number().finite().min(0), yPt: v.number().finite().min(0), widthPt: physicalLength, heightPt: physicalLength }),
    binding: v.discriminatedUnion('kind', [
      v.strictObject({ kind: v.literal('field'), key: dataKeySchema }),
      v.strictObject({ kind: v.literal('check'), key: dataKeySchema, equals: v.literal(true), mark: v.literal('check') }),
    ]),
  })).max(1_000),
  skipped: v.number().int().nonnegative(),
})

export type DocumentPdfSource = v.infer<typeof documentPdfSourceSchema>

export const draftPrintTemplate = v.strictObject({ id: documentTemplateIdSchema, name: v.string().min(1) })
export const draftPrintTemplatesPage = v.strictObject({ items: v.array(draftPrintTemplate), nextCursor: v.string().nullable() })
export const documentTemplatePreviewSchema = v.strictObject({
  formId: formIdSchema.exactOptional(), locale: localeSchema.exactOptional(),
  submissionId: submissionIdSchema.exactOptional(), sampleValues: formValuesSchema.exactOptional(),
}).refine(input => input.submissionId === undefined || input.sampleValues === undefined, 'Choose a saved response or sample values.')
export type DocumentTemplatePreviewInput = v.infer<typeof documentTemplatePreviewSchema>
const documentTemplateName = v.string().trim().min(1).max(160)
const documentTemplateVersion = v.number().int().min(1).max(2_147_483_647)
export const documentTemplateKindSchema = v.enum(['designed', 'overlay'])
export const documentTemplateSummarySchema = v.strictObject({
  id: documentTemplateIdSchema, name: documentTemplateName, kind: documentTemplateKindSchema,
  formId: formIdSchema.nullable(), version: documentTemplateVersion, archivedAt: v.iso.datetime().exactOptional(),
})
const documentSigningProvider = v.string().max(129).regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/u)
export const documentSigningProvidersSchema = v.strictObject({ items: v.array(documentSigningProvider) })
export const documentSigningPolicySchema = v.strictObject({
  provider: documentSigningProvider,
  reason: v.string().trim().min(1).max(240).regex(/^[^\p{Cc}]+$/u),
  visible: v.strictObject({
    page: v.number().int().min(1).max(10_000),
    rect: v.strictObject({
      xPt: v.number().finite().min(0).max(10_000), yPt: v.number().finite().min(0).max(10_000),
      wPt: v.number().finite().positive().max(10_000), hPt: v.number().finite().positive().max(10_000),
    }),
  }).exactOptional(),
})
export type DocumentSigningPolicy = v.infer<typeof documentSigningPolicySchema>
export const documentTemplateDetailSchema = v.strictObject({
  ...documentTemplateSummarySchema.shape, definition: documentTemplateDefinition, sign: documentSigningPolicySchema.exactOptional(),
})
export const documentTemplatesPageSchema = v.strictObject({ items: v.array(documentTemplateSummarySchema), nextCursor: v.string().nullable() })
const documentTemplateWrite = { name: documentTemplateName, definition: documentTemplateDefinition, sign: documentSigningPolicySchema.nullable().exactOptional() }
export const updateDocumentTemplateSchema = v.strictObject(documentTemplateWrite)
export const createDocumentTemplateSchema = v.strictObject({
  ...documentTemplateWrite, formId: formIdSchema.nullable().exactOptional(), kind: documentTemplateKindSchema.exactOptional(),
})
export type DocumentTemplateSummary = v.infer<typeof documentTemplateSummarySchema>
export type DocumentTemplateDetail = v.infer<typeof documentTemplateDetailSchema>
export type CreateDocumentTemplate = v.infer<typeof createDocumentTemplateSchema>
export type UpdateDocumentTemplate = v.infer<typeof updateDocumentTemplateSchema>

export type DraftPrintTemplate = v.infer<typeof draftPrintTemplate>
export type SubmissionQueryField = v.infer<typeof submissionQueryFieldSchema>
export type SubmissionsPage = v.infer<typeof submissionsPageSchema>
export type SubmissionDetail = v.infer<typeof submissionDetailSchema>
export type SubmissionEvent = v.infer<typeof submissionEventSchema>
export type SubmissionAttachment = v.infer<typeof submissionAttachmentSchema>

export const notificationDeliveryStatusSchema = v.enum(['queued', 'retry_wait', 'sent', 'skipped', 'dead', 'finished'])
export const submissionNotificationsSchema = v.strictObject({
  receipt: notificationDeliveryStatusSchema.nullable(),
  team: v.array(v.strictObject({ status: notificationDeliveryStatusSchema, count: v.number().int().positive() })),
})
export type NotificationDeliveryStatus = v.infer<typeof notificationDeliveryStatusSchema>
export type SubmissionNotifications = v.infer<typeof submissionNotificationsSchema>

export const submissionTagSchema = v.string().trim().min(1).max(64).refine(tag => !tag.includes('\0'), 'Invalid tag.')
export const submissionTagsSchema = v.array(submissionTagSchema).max(32)
const metadataPatchFields = {
  status: v.string().min(1).max(64).exactOptional(), assigneeId: submissionAssigneeIdSchema.nullable().exactOptional(),
  tags: submissionTagsSchema.refine(items => new Set(items).size === items.length, 'Choose distinct tags.').exactOptional(),
}
const submissionMetadataPatch = v.strictObject(metadataPatchFields)
const submissionPatch = v.strictObject({ ...metadataPatchFields, values: v.record(v.json<unknown>()).exactOptional() })
export const patchSubmissionSchema: v.Schema<v.infer<typeof submissionPatch>, unknown, unknown> = submissionPatch
  .refine(input => Object.keys(input).length > 0, 'Choose at least one response change.')
export type PatchSubmission = v.infer<typeof patchSubmissionSchema>
export const submissionEditPluginSchema = v.strictObject({
  id: pluginIdSchema, version: v.string(),
  runtimeUrl: v.string().regex(/^\/_plugins\/[a-z][a-z0-9-]{1,39}\/[A-Za-z0-9.+-]+\/runtime\.js(?:\?v=[A-Za-z0-9_-]{43})?$/u),
  integrity: v.string(),
})
type EditContextValue = null | string | number | boolean | readonly EditContextValue[] | { readonly [key: string]: EditContextValue }
const submissionEditContextFields = {
  form: v.strictObject({ id: formIdSchema, versionId: versionIdSchema, version: v.number().int().positive(), title: v.string(), schema: formSchema }),
  session: v.strictObject({ id: v.string(), nowAnchor: v.iso.datetime(), locale: v.string(), timezone: v.string() }),
  values: v.record(v.json<unknown>()), lockedKeys: v.array(v.string()),
  linkContext: v.strictObject({ prefill: v.record(v.json<EditContextValue>()), url: v.record(v.string()), device: v.record(v.string()).exactOptional() }),
  verified: v.strictObject({ email: v.string().exactOptional(), phone: v.string().exactOptional() }),
  plugins: v.array(submissionEditPluginSchema),
}
export const submissionEditContextSchema = v.strictObject({
  ...submissionEditContextFields, usesTenantScripts: v.literal(true).exactOptional(),
  correction: v.strictObject({ verifiedRecipient: v.boolean(), fields: v.array(v.strictObject({ key: dataKeySchema, label: textSchema })) }).exactOptional(),
})
export type SubmissionEditContext = v.infer<typeof submissionEditContextSchema>
export const submissionCorrectionIdSchema = v.string().regex(/^cor_[0-9A-HJKMNP-TV-Z]{26}$/u)
const correctionFieldKeys = v.array(dataKeySchema).min(1).max(200)
  .refine(keys => new Set(keys).size === keys.length, 'Choose distinct correction fields.')
const correctionNoteSchema = v.string().trim().min(1).max(2_000).refine(note => !note.includes('\0'), 'Invalid correction note.')
export const createSubmissionCorrectionSchema = v.strictObject({
  note: correctionNoteSchema,
  fieldKeys: correctionFieldKeys.nullable(),
})
export const submissionCorrectionReceiptSchema = v.strictObject({
  id: submissionCorrectionIdSchema, createdAt: v.iso.datetime(), expiresAt: v.iso.datetime(),
})
export type CreateSubmissionCorrection = v.infer<typeof createSubmissionCorrectionSchema>
export type SubmissionCorrectionReceipt = v.infer<typeof submissionCorrectionReceiptSchema>
const respondentScriptSourceSchema = v.strictObject({ name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u), source: v.string() })
export const respondentEditContextSchema = v.strictObject({
  ...submissionEditContextFields, expiresAt: v.iso.datetime(), remoteValidators: v.array(nodeTypeSchema).exactOptional(),
  tenantScripts: v.array(respondentScriptSourceSchema).exactOptional(),
  tenantValidatorScripts: v.array(respondentScriptSourceSchema).exactOptional(),
  correction: v.strictObject({ note: correctionNoteSchema, fieldKeys: v.array(dataKeySchema) }).exactOptional(),
})
export const respondentEditSavedSchema = v.strictObject({ updatedAt: v.iso.datetime() })
export type RespondentEditContext = v.infer<typeof respondentEditContextSchema>
export const patchSubmissionMetadataSchema: v.Schema<v.infer<typeof submissionMetadataPatch>, unknown, unknown> = submissionMetadataPatch
  .refine(input => Object.keys(input).length > 0, 'Choose at least one response setting.')
export const submissionMetadataSchema = submissionSummarySchema.pick({ id: true, status: true, assigneeId: true, tags: true, updatedAt: true })
export type PatchSubmissionMetadata = v.infer<typeof patchSubmissionMetadataSchema>
export type SubmissionMetadata = v.infer<typeof submissionMetadataSchema>
export const submissionAssigneeSchema = v.strictObject({ id: submissionAssigneeIdSchema, name: v.string() })
export const submissionAssigneesPageSchema = v.strictObject({ items: v.array(submissionAssigneeSchema), nextCursor: v.string().nullable() })
export const submissionBulkResultSchema = v.strictObject({ matched: v.number().int().nonnegative(), updated: v.number().int().nonnegative() })
export type SubmissionAssignee = v.infer<typeof submissionAssigneeSchema>
export type SubmissionBulkResult = v.infer<typeof submissionBulkResultSchema>
export type SubmissionBulkAction =
  | { readonly action: 'setStatus'; readonly params: { readonly status: string } }
  | { readonly action: 'assign'; readonly params: { readonly assigneeId: string | null } }
  | { readonly action: 'addTags' | 'removeTags'; readonly params: { readonly tags: readonly string[] } }
export type SubmissionBulkUpdate = { readonly formId: string } & SubmissionBulkAction & (
  | { readonly ids: readonly string[]; readonly filter?: never }
  | { readonly filter: Cond; readonly ids?: never }
)

export const inboxActionModeSchema = v.enum(['single', 'bulk'])
export const inboxActionParamsSchema = v.record(v.string(), v.unknown())
const inboxActionDescriptorSchema = v.strictObject({
  pluginId: pluginIdSchema, name: v.string().min(1).max(80), label: textSchema, icon: v.string(),
  scope: v.enum(['single', 'bulk', 'both']), paramsSchema: inboxActionParamsSchema.exactOptional(),
})
export const inboxActionsSchema = v.strictObject({ items: v.array(inboxActionDescriptorSchema) })
export const inboxActionResultSchema = v.strictObject({ message: textSchema.exactOptional() })
export type InboxActionDescriptor = v.infer<typeof inboxActionDescriptorSchema>
export type InboxActionMode = v.infer<typeof inboxActionModeSchema>
export type InboxActionResult = v.infer<typeof inboxActionResultSchema>
export interface InboxActionInput {
  readonly ids: readonly string[]
  readonly mode: InboxActionMode
  readonly params?: unknown
}

export const savedViewIdSchema = v.string().regex(/^svw_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const savedViewVisibilitySchema = v.enum(['personal', 'shared'])
const viewName = v.string().trim().min(1).max(120).refine(value => !value.includes('\0'), 'Invalid view name.')
export const createSavedViewSchema = v.strictObject({ name: viewName, visibility: savedViewVisibilitySchema, query: querySchema })
const viewPatch = v.strictObject({
  name: viewName.exactOptional(), visibility: savedViewVisibilitySchema.exactOptional(), query: querySchema.exactOptional(),
})
export const patchSavedViewSchema: v.Schema<v.infer<typeof viewPatch>, unknown, unknown> = viewPatch
  .refine(input => Object.keys(input).length > 0, 'Choose at least one view setting.')
export const savedViewSchema = createSavedViewSchema.extend({
  id: savedViewIdSchema, formId: formIdSchema, revision: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
})
export const savedViewsPageSchema = v.strictObject({ items: v.array(savedViewSchema), nextCursor: v.string().nullable() })
export type CreateSavedView = v.infer<typeof createSavedViewSchema>
export type PatchSavedView = v.infer<typeof patchSavedViewSchema>
export type SavedView = v.infer<typeof savedViewSchema>
export type SavedViewVisibility = v.infer<typeof savedViewVisibilitySchema>

export const exportIdSchema = v.string().regex(/^exp_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const exportFormats = ['csv', 'json', 'xlsx', 'zip'] as const
export const exportFormatSchema = v.enum(exportFormats)
const exportOptions = {
  repeat: v.enum(['rows', 'tables']).exactOptional(),
  bom: v.boolean().exactOptional(),
  includeFiles: v.boolean().exactOptional(),
}
export const scheduledExportQuerySchema = v.strictObject({ ...querySelectionShape, ...exportOptions })
export const exportQuerySchema = querySchema.omit({ sort: true }).extend({ ids: submissionIdsSchema.exactOptional(), ...exportOptions })
export const responseExportRequestSchema = exportQuerySchema.extend({ format: exportFormatSchema, transformer: tenantScriptIdSchema.exactOptional() })
  .refine(({ format, includeFiles }) => includeFiles !== true || format === 'zip', 'Choose ZIP to include attachments.')
  .refine(({ format, repeat }) => repeat !== 'tables' || format === 'xlsx' || format === 'zip', 'Choose XLSX or ZIP to get separate repeat tables.')
export const responseExportAcceptedSchema = v.strictObject({ id: exportIdSchema, status: v.literal('queued') })
export const exportStatusSchema = v.enum(['queued', 'running', 'ready', 'failed'])
const exportCount = v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const responseExportSchema = v.strictObject({
  id: exportIdSchema, formId: formIdSchema, format: exportFormatSchema, status: exportStatusSchema,
  processedCount: exportCount, rowCount: exportCount.nullable(), failureCode: v.string().nullable(),
  createdAt: v.iso.datetime(), completedAt: v.iso.datetime().nullable(), expiresAt: v.iso.datetime().nullable(),
})
export const exportTransformerOption = v.strictObject({
  id: tenantScriptIdSchema, name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u),
})
export const responseExportsPageSchema = v.strictObject({
  items: v.array(responseExportSchema), nextCursor: v.string().nullable(), formats: v.array(exportFormatSchema),
  transformers: v.array(exportTransformerOption).exactOptional(),
})
export const responseExportLinkSchema = v.strictObject({ url: v.string().regex(/^\/api\/v1\/exports\/exp_[0-9A-HJKMNP-TV-Z]{26}\/download\?/u),
  expiresAt: v.iso.datetime() })
export type ResponseExportRequest = v.infer<typeof responseExportRequestSchema>
export type ResponseExport = v.infer<typeof responseExportSchema>
export type ResponseExportsPage = v.infer<typeof responseExportsPageSchema>
export type ExportFormat = v.infer<typeof exportFormatSchema>

export const exportScheduleIdSchema = v.string().regex(/^esc_[0-9A-HJKMNP-TV-Z]{26}$/u)
const scheduleName = v.string().trim().min(1).max(120).refine(value => !value.includes('\0'), 'Invalid schedule name.')
export const scheduleCronSchema = v.string().trim().max(120).regex(/^[\w*?,/#L-]+(?:[ \t]+[\w*?,/#L-]+){4}$/u)
export const scheduleZoneSchema = v.string().trim().max(80).regex(/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)*$/u)
const scheduleRecipients = v.array(submissionAssigneeIdSchema).min(1).max(20)
  .refine(ids => new Set(ids).size === ids.length, 'Choose distinct recipients.')
const exportScheduleFields = {
  name: scheduleName, cron: scheduleCronSchema, timeZone: scheduleZoneSchema, format: exportFormatSchema,
  query: scheduledExportQuerySchema, recipientIds: scheduleRecipients,
}
export const createExportScheduleSchema = v.strictObject({ ...exportScheduleFields, enabled: v.boolean().exactOptional() })
const exportSchedulePatch = v.strictObject({
  name: scheduleName.exactOptional(), cron: scheduleCronSchema.exactOptional(), timeZone: scheduleZoneSchema.exactOptional(),
  format: exportFormatSchema.exactOptional(), query: scheduledExportQuerySchema.exactOptional(),
  recipientIds: scheduleRecipients.exactOptional(), enabled: v.boolean().exactOptional(),
})
export const patchExportScheduleSchema: v.Schema<v.infer<typeof exportSchedulePatch>, unknown, unknown> = exportSchedulePatch
  .refine(input => Object.keys(input).length > 0, 'Choose at least one schedule setting.')
export const exportScheduleSchema = v.strictObject({
  ...exportScheduleFields, id: exportScheduleIdSchema, formId: formIdSchema, enabled: v.boolean(), nextAt: v.iso.datetime().nullable(),
  lastRunAt: v.iso.datetime().nullable(), lastQueuedCount: v.number().int().min(0).max(20).nullable(), lastFailureCode: v.string().nullable(),
  revision: v.number().int().positive().max(Number.MAX_SAFE_INTEGER), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
})
export const exportSchedulesPageSchema = v.strictObject({ items: v.array(exportScheduleSchema), nextCursor: v.string().nullable() })
export type CreateExportSchedule = v.infer<typeof createExportScheduleSchema>
export type PatchExportSchedule = v.infer<typeof patchExportScheduleSchema>
export type ExportSchedule = v.infer<typeof exportScheduleSchema>
export type ExportSchedulesPage = v.infer<typeof exportSchedulesPageSchema>
