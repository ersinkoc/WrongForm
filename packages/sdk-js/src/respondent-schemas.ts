import { v } from '@oxog/vld'
import { dataKeySchema, formSchema, nodeIdSchema, optionSchema, paymentQuoteAmountSchema } from '@wrongform/schema'
import { privateFileLinkSchema, runtimeScriptSourceSchema } from './wire-schemas.js'
import type { JsonValue } from './schemas.js'

const date = v.iso.datetime({ offset: true })
const values = v.record(v.json<JsonValue>())
export const respondentDraft = v.strictObject({ values, pageId: v.string().nullable() })
const verified = v.object({ email: v.string().exactOptional(), phone: v.string().exactOptional() })
export const respondentProofChallenge = v.strictObject({
  challenge: v.string().regex(/^[A-Za-z0-9_-]{22}$/u), difficulty: v.union([v.literal(16), v.literal(20)]),
  expiresAt: v.iso.datetime({ offset: true }), sig: v.string().regex(/^[A-Za-z0-9_-]{43}$/u),
})
export type RespondentProofChallenge = v.infer<typeof respondentProofChallenge>

export const respondentBootstrap = v.object({
  session: v.object({ id: v.string(), nowAnchor: date, timezone: v.string(), locale: v.string(), expiresAt: date }),
  form: v.object({ id: v.string(), versionId: v.string(), version: v.number(), title: v.string(), schema: formSchema }),
  registry: v.object({
    plugins: v.array(v.object({ id: v.string(), version: v.string(), runtimeUrl: v.string(), integrity: v.string() })),
    remoteValidators: v.array(v.string()).exactOptional(),
    tenantScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
    tenantValidatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
  }),
  theme: v.record(v.json<JsonValue>()), messages: v.record(v.string()),
  map: v.object({ attribution: v.object({ text: v.string(), url: v.string().exactOptional() }), maxZoom: v.number(), search: v.boolean() }).exactOptional(),
  initialValues: values, lockedKeys: v.array(v.string()),
  linkContext: v.object({ prefill: values, url: v.record(v.string()), device: v.record(v.string()).exactOptional() }),
  analyticsEnabled: v.literal(true).exactOptional(),
  draft: respondentDraft.exactOptional(),
  verified,
})
export const respondentMapPlaces = v.object({ places: v.array(v.object({ label: v.string(), latitude: v.number(), longitude: v.number() })) })

export const startedRespondent = v.object({ sessionToken: v.string(), bootstrap: respondentBootstrap })
export type RespondentBootstrap = v.infer<typeof respondentBootstrap>
export type RespondentDraft = v.infer<typeof respondentDraft>

export const respondentTimeLeft = v.object({ formMs: v.number().nullable(), pageMs: v.number().nullable() })
export type RespondentTimeLeft = v.infer<typeof respondentTimeLeft>

export type VerificationChannel = 'email' | 'phone'
export const respondentVerification = v.object({ fieldKey: dataKeySchema, value: v.string(), verified })
export type RespondentVerification = v.infer<typeof respondentVerification>

export const completedRespondentValidation = v.object({
  status: v.literal('done'), valid: v.boolean(), data: values.nullable(), messageKey: v.string().exactOptional(),
})

export const respondentOptions = v.array(optionSchema).max(1_000)

export interface RespondentSubmissionInput {
  readonly values: Readonly<Record<string, JsonValue>>
  readonly visitedPages: readonly string[]
  readonly clientDurationMs: number
  readonly questionMs?: Readonly<Record<string, number>>
  readonly honeypot?: string
  readonly paymentIntentId?: string
}

const checkoutRedirect = v.url().refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && url.username === '' && url.password === ''
}, 'Expected an HTTPS checkout address')
export const respondentPaymentIntent = v.strictObject({
  paymentIntentId: v.string().regex(/^pmt_[0-9A-HJKMNP-TV-Z]{26}$/u),
  client: v.discriminatedUnion('kind', [
    v.strictObject({ kind: v.literal('redirect'), url: checkoutRedirect }),
    v.strictObject({ kind: v.literal('secret'), value: v.string().min(1) }),
  ]),
  expiresAt: date,
  quote: paymentQuoteAmountSchema.extend({
    fieldId: nodeIdSchema, fieldPath: v.array(v.union([dataKeySchema, v.number().int().nonnegative()])).min(1),
    provider: v.string(), mode: v.enum(['capture', 'authorize']), description: v.string(),
  }),
})
export type RespondentPaymentIntent = v.infer<typeof respondentPaymentIntent>
export const recoverableRespondentPaymentIntent = respondentPaymentIntent.extend({
  client: v.union([respondentPaymentIntent.shape.client, v.strictObject({ kind: v.literal('verify') })]),
})
export type RecoverableRespondentPaymentIntent = v.infer<typeof recoverableRespondentPaymentIntent>

const respondentSubmissionConfirmation = v.discriminatedUnion('kind', [
  v.object({ kind: v.literal('message'), title: v.string(), body: v.string(), showEditLink: v.boolean(), showPdfDownload: v.boolean(),
    results: v.array(v.object({ label: v.string(), value: v.string(), title: v.string().exactOptional(), text: v.string().exactOptional() })).exactOptional() }),
  v.object({ kind: v.literal('redirect'), url: privateFileLinkSchema.shape.url }),
])
export const respondentSubmissionReceipt = v.object({
  submissionId: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u),
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  confirmation: respondentSubmissionConfirmation,
  editToken: v.string().regex(/^[A-Za-z0-9_-]{43}$/u).exactOptional(),
  trackingToken: v.string().regex(/^[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{43})?$/u).exactOptional(),
  pdfUrl: v.string().exactOptional(),
  receiptPdf: v.literal(true).exactOptional(),
})
export type RespondentSubmissionReceipt = v.infer<typeof respondentSubmissionReceipt>
