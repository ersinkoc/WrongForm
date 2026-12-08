import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { MagicLinkDestination } from '@wrongform/plugin-sdk'

const job = 'send'
const platformJob = 'send-platform'
const payload = v.strictObject({ email: v.email() })
const deliveryOptions = { retryLimit: 2, expireInSeconds: 60 }

export default defineServer(ctx => {
  ctx.lifecycle.onStart(() => {
    if (typeof ctx.magicLinks.issue !== 'function' || typeof ctx.notify.send !== 'function') {
      throw new TypeError('Magic link authentication requires identity and notification services')
    }
  })
  async function deliver(email: string, signal: AbortSignal, destination?: MagicLinkDestination) {
    signal.throwIfAborted()
    const issued = await ctx.magicLinks.issue(email, destination)
    if (!issued) return
    signal.throwIfAborted()
    await ctx.notify.send({ to: issued.recipient, locale: issued.locale, template: 'magic-link', data: { url: issued.url } })
  }
  ctx.jobs.define(job, payload, ({ email }, { signal }) => deliver(email, signal), deliveryOptions)
  ctx.jobs.define(platformJob, payload, ({ email }, { signal }) => deliver(email, signal, 'platform'), deliveryOptions)

  ctx.authProviders.register({
    name: 'magic-link', kind: 'primary',
    magicLink: {
      async request(email, destination) { await ctx.jobs.enqueue(destination === 'platform' ? platformJob : job, { email }) },
      redeem: (token, origin) => ctx.magicLinks.redeem(token, origin),
    },
  })
})
