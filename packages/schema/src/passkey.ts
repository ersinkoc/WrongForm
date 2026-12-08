import { v } from '@oxog/vld'

export const passkeyIdSchema = v.string().regex(/^pky_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const passkeyLabelSchema = v.string().trim().min(1).max(80).refine(value => !value.includes('\0'), 'Expected a passkey label.')
export const passkeyChallengeSchema = v.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u)
export const passkeySummarySchema = v.strictObject({
  id: passkeyIdSchema, label: passkeyLabelSchema, createdAt: v.iso.datetime(), lastUsedAt: v.iso.datetime().nullable(),
})
export const passkeyListSchema = v.strictObject({ origin: v.string().nullable(), keys: v.array(passkeySummarySchema) })
export const passkeyMfaAvailabilitySchema = v.strictObject({ available: v.boolean() })
export const passkeyRegistrationOptionsSchema = v.strictObject({
  challenge: passkeyChallengeSchema,
  options: v.object({
    rp: v.object({ id: v.string(), name: v.string() }),
    user: v.object({ id: v.string(), name: v.string(), displayName: v.string() }),
    challenge: passkeyChallengeSchema,
    pubKeyCredParams: v.array(v.object({ type: v.literal('public-key'), alg: v.number().int() })).min(1),
    timeout: v.number().int().positive(),
    excludeCredentials: v.array(v.object({ id: v.string(), type: v.literal('public-key') })),
    authenticatorSelection: v.object({
      residentKey: v.literal('required'), userVerification: v.literal('required'), requireResidentKey: v.literal(true),
    }),
    attestation: v.literal('none'),
  }),
})

export const passkeyAuthenticationOptionsSchema = v.strictObject({
  challenge: passkeyChallengeSchema,
  options: v.object({
    challenge: passkeyChallengeSchema, rpId: v.string(), timeout: v.number().int().positive(),
    userVerification: v.literal('required'),
    allowCredentials: v.array(v.object({ id: v.string(), type: v.literal('public-key') })).default([]),
  }),
})

export type PasskeyList = v.infer<typeof passkeyListSchema>
export type PasskeyRegistrationOptions = v.infer<typeof passkeyRegistrationOptionsSchema>
export type PasskeyAuthenticationOptions = v.infer<typeof passkeyAuthenticationOptionsSchema>
export type PasskeySummary = v.infer<typeof passkeySummarySchema>
