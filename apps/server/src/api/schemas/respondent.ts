import { v } from '@oxog/vld'
import type { ExprValue } from '@wrongform/engine'
import { dataKeySchema, formSchema, localeSchema, nodeIdSchema, nodeTypeSchema, opaqueTokenSchema, optionSchema, pageIdSchema, pluginIdSchema } from '@wrongform/kernel'
import { accessLinkLocatorSchema, validLinkText } from './access-links.js'
import { formIdSchema } from './forms.js'
import { runtimeScriptSourceSchema } from './tenant-scripts.js'

const date = v.iso.datetime({ offset: true })
export const respondentSessionIdSchema = v.string().regex(/^rs_[0-9A-HJKMNP-TV-Z]{26}$/u)
const initialValues = v.record(v.json<unknown>())
export const respondentLocaleSchema = v.strictObject({ locale: localeSchema.max(255) })
export const respondentDraftSchema = v.strictObject({ values: initialValues, pageId: pageIdSchema.nullable() })
export const respondentClockSchema = v.strictObject({ pageId: pageIdSchema.nullable() })
const remainingMs = v.number().int().nonnegative().nullable()
export const respondentTimeLeftSchema = v.strictObject({ formMs: remainingMs, pageMs: remainingMs })
export const respondentVerifiedSchema = v.object({ email: v.string().exactOptional(), phone: v.string().exactOptional() })
export type RespondentDraft = v.infer<typeof respondentDraftSchema>
export type RespondentVerified = v.infer<typeof respondentVerifiedSchema>

export const respondentLinkContextSchema = v.strictObject({ prefill: v.record(v.json<ExprValue>()), url: v.record(v.string()), device: v.record(v.string()).exactOptional() })
export type RespondentLinkContext = v.infer<typeof respondentLinkContextSchema>

const urlValue = v.string().max(4_096).refine(validLinkText, 'Invalid URL value.')
export const respondentProofChallengeSchema = v.strictObject({
  challenge: v.string().regex(/^[A-Za-z0-9_-]{22}$/u), difficulty: v.union([v.literal(16), v.literal(20)]),
  expiresAt: date, sig: v.string().regex(/^[A-Za-z0-9_-]{43}$/u),
})
const respondentProof = respondentProofChallengeSchema.extend({ nonce: v.number().int().min(0).max(0xffff_ffff) })
export const startRespondentSchema = v.strictObject({
  link: accessLinkLocatorSchema,
  locale: localeSchema.exactOptional(),
  prefill: v.record(dataKeySchema, urlValue).exactOptional(),
  pow: respondentProof.exactOptional(),
})

const runtimeBundle = v.strictObject({
  id: pluginIdSchema, version: v.string(), runtimeUrl: v.string(), integrity: v.string(),
})
export const runtimePresentationSchema = v.strictObject({
  theme: v.record(v.json<unknown>()),
  messages: v.record(v.string()),
})
const mapCoordinates = { latitude: v.number().min(-90).max(90), longitude: v.number().min(-180).max(180) }
export const mapPlaceSchema = v.strictObject({ label: v.string().min(1).max(500), ...mapCoordinates })
export const respondentMapPlacesSchema = v.strictObject({ places: v.array(mapPlaceSchema).max(10) })
export const respondentMapSearchSchema = v.strictObject({ text: v.string().trim().min(2).max(200).refine(validLinkText, 'Invalid search text.') })
const tileIndex = v.number().int().min(0).max(4_194_303)
export const respondentMapTileSchema = v.strictObject({ z: v.number().int().min(0).max(22), x: tileIndex, y: tileIndex })
export const respondentMapSchema = v.strictObject({
  attribution: v.strictObject({ text: v.string().min(1).max(500), url: v.url().exactOptional() }),
  maxZoom: v.number().int().min(0).max(22), search: v.boolean(),
})

export const respondentBootstrapSchema = runtimePresentationSchema.extend({
  session: v.strictObject({ id: respondentSessionIdSchema, nowAnchor: date, timezone: v.string(), locale: localeSchema, expiresAt: date }),
  form: v.strictObject({ id: formIdSchema, versionId: v.string(), version: v.number().int().positive(), title: v.string(), schema: formSchema }),
  registry: v.strictObject({
    plugins: v.array(runtimeBundle), remoteValidators: v.array(nodeTypeSchema).exactOptional(),
    tenantScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
    tenantValidatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
  }),
  map: respondentMapSchema.exactOptional(),
  initialValues, linkContext: respondentLinkContextSchema, lockedKeys: v.array(dataKeySchema),
  analyticsEnabled: v.literal(true).exactOptional(), verified: respondentVerifiedSchema, draft: respondentDraftSchema.exactOptional(),
})
export const startedRespondentSchema = v.strictObject({ sessionToken: v.string(), bootstrap: respondentBootstrapSchema })
export type RespondentBootstrap = v.infer<typeof respondentBootstrapSchema>

export const requestRespondentResumeSchema = v.strictObject({ email: v.email().trim().max(254) })
export const respondentResumeTokenSchema = v.string().regex(/^[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{43})?$/u)
export const redeemRespondentResumeSchema = v.strictObject({ token: respondentResumeTokenSchema })
export const refreshRespondentResumeSchema = v.strictObject({ locator: opaqueTokenSchema })

export const verificationChannelSchema = v.enum(['email', 'phone'])
export type VerificationChannel = v.infer<typeof verificationChannelSchema>
export const startVerificationSchema = v.strictObject({ value: v.string().trim().min(1).max(254) })
export const checkVerificationSchema = v.strictObject({ code: v.string().regex(/^[0-9]{6}$/u) })
export const confirmedVerificationSchema = v.strictObject({
  fieldKey: dataKeySchema, value: v.string(), verified: respondentVerifiedSchema,
})

const respondentFieldPath = v.array(v.union([dataKeySchema, v.number().int().min(0).max(499)])).min(1).max(7)
  .refine(path => path.length % 2 === 1 && path.every((part, index) => typeof part === (index % 2 === 0 ? 'string' : 'number')),
    'Expected a field key path with optional repeat indexes.')
export const respondentDataSourceSchema = v.strictObject({ path: respondentFieldPath, params: v.record(v.json<unknown>()) })
export const respondentRemoteValidationSchema = respondentDataSourceSchema.extend({ validatorId: nodeTypeSchema })
export const respondentOptionsSchema = v.array(optionSchema).max(1_000)
  .refine(options => new Set(options.map(option => option.value)).size === options.length, 'Expected distinct option values.')
export const completedRemoteValidationSchema = v.strictObject({
  status: v.literal('done'), valid: v.boolean(), data: v.record(v.json<unknown>()).nullable(), messageKey: v.string().exactOptional(),
})

export const maxRespondentSubmissionBytes = 1_048_576
export const rawRespondentValuesSchema = v.record(v.json<unknown>())
export const respondentPaymentIntentIdSchema = v.string().regex(/^pmt_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const respondentEditRemoteValidationSchema = v.strictObject({
  path: respondentFieldPath, validatorId: nodeTypeSchema, values: rawRespondentValuesSchema,
})
export const respondentDatasetSchema = v.strictObject({
  path: respondentFieldPath,
  q: v.string().trim().max(100).refine(validLinkText, 'Invalid search text.'),
  values: rawRespondentValuesSchema,
})
export const respondentSubmissionSchema = v.strictObject({
  values: rawRespondentValuesSchema,
  visitedPages: v.array(pageIdSchema),
  honeypot: v.string().exactOptional(),
  paymentIntentId: respondentPaymentIntentIdSchema.exactOptional(),
  clientDurationMs: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  questionMs: v.record(nodeIdSchema, v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)).exactOptional(),
})
export type RespondentSubmission = v.infer<typeof respondentSubmissionSchema>

export const fieldReceiptSchema = v.strictObject({ value: v.string(), title: v.string().exactOptional(), text: v.string().exactOptional() })
export const respondentSubmissionConfirmationSchema = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('message'), title: v.string(), body: v.string(), showEditLink: v.boolean(), showPdfDownload: v.boolean(),
    results: v.array(fieldReceiptSchema.extend({ label: v.string() })).exactOptional() }),
  v.strictObject({ kind: v.literal('redirect'), url: v.url() }),
])
const submissionIdentity = {
  submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  confirmation: respondentSubmissionConfirmationSchema, receiptPdf: v.literal(true).exactOptional(),
}
export const respondentSubmissionReceiptSchema = v.strictObject({
  ...submissionIdentity, editToken: opaqueTokenSchema.exactOptional(), trackingToken: v.string().regex(/^[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{43})?$/u).exactOptional(), pdfUrl: v.string().exactOptional(),
})
export const storedSubmissionReceiptSchema = v.strictObject({ ...submissionIdentity, editable: v.boolean(), tracked: v.literal(true).exactOptional() })
