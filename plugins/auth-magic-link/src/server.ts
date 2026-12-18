import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { MagicLinkDestination } from '@wrongform/plugin-sdk'

const job = 'send'
const platformJob = 'send-platform'
const continuationJob = 'send-continuation'
const payload = v.strictObject({ email: v.email() })
const continuationPayload = payload.extend({
  destination: v.enum(['organization', 'platform']).exactOptional(),
  returnTo: v.string().min(1).max(2048),
})
const deliveryOptions = { retryLimit: 2, expireInSeconds: 60 }

export default defineServer(ctx => {
  ctx.lifecycle.onStart(() => {
    if (typeof ctx.magicLinks.issue !== 'function' || typeof ctx.notify.send !== 'function') {
      throw new TypeError('Magic link authentication requires identity and notification services')
    }
  })
  async function deliver(email: string, signal: AbortSignal, destination?: MagicLinkDestination, returnTo?: string) {
    signal.throwIfAborted()
    const issued = await ctx.magicLinks.issue(email, destination, returnTo)
    if (!issued) return
    signal.throwIfAborted()
    await ctx.notify.send({ to: issued.recipient, locale: issued.locale, template: 'magic-link', data: { url: issued.url } })
  }
  ctx.jobs.define(job, payload, ({ email }, { signal }) => deliver(email, signal), deliveryOptions)
  ctx.jobs.define(platformJob, payload, ({ email }, { signal }) => deliver(email, signal, 'platform'), deliveryOptions)
  ctx.jobs.define(continuationJob, continuationPayload, ({ email, destination, returnTo }, { signal }) =>
    deliver(email, signal, destination, returnTo), deliveryOptions)

  ctx.authProviders.register({
    name: 'magic-link', kind: 'primary',
    magicLink: {
      async request(email, destination, returnTo) {
        if (returnTo !== undefined) {
          await ctx.jobs.enqueue(continuationJob, { email, returnTo, ...(destination !== undefined && { destination }) })
          return
        }
        await ctx.jobs.enqueue(destination === 'platform' ? platformJob : job, { email })
      },
      redeem: (token, origin) => ctx.magicLinks.redeem(token, origin),
    },
  })
})
