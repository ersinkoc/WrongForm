import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { EventData } from '@wrongform/plugin-sdk'
import { maskResponseData, restoreResponseData } from './mask.js'

const json = v.json<EventData>()
const maskRequest = v.strictObject({
  mode: v.enum(['mask', 'block']),
  payload: json,
  paths: v.array(v.array(v.union([v.string(), v.number().int().min(0)])).min(1)),
  hasImages: v.boolean(),
})
const restoreRequest = v.strictObject({
  payload: json,
  masks: v.array(v.strictObject({ token: v.string().regex(/^⟦PII_[1-9]\d*⟧$/u), value: json })),
})

export default defineServer(ctx => {
  ctx.hooks.on('ai.beforeRequest', ({ request }, context) => {
    if (!Object.hasOwn(request, 'responsePrivacy')) return
    const parsed = maskRequest.safeParse(request.responsePrivacy)
    if (!parsed.success) return context.veto('validation.ai_privacy_scope', 'The response privacy input is invalid')
    const { mode, payload, paths, hasImages } = parsed.data
    const masked = maskResponseData(payload, paths)
    if (mode === 'block' && (hasImages || masked.masks.length)) {
      context.veto('validation.ai_pii_blocked', 'The organization blocks sensitive AI response inputs')
    }
    return { request: { privacyApplied: true, payload: masked.data, masks: masked.masks } }
  })

  ctx.hooks.on('ai.afterResponse', ({ response }, context) => {
    if (!Object.hasOwn(response, 'responsePrivacy')) return
    const parsed = restoreRequest.safeParse(response.responsePrivacy)
    if (!parsed.success) return context.veto('validation.ai_privacy_scope', 'The response privacy output is invalid')
    const { payload, masks } = parsed.data
    return { response: { privacyApplied: true, payload: restoreResponseData(payload, masks) } }
  })
})
