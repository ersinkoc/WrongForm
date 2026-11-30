import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

const job = 'send'
const payload = v.strictObject({ email: v.email() })

export default defineServer(ctx => {
  ctx.lifecycle.onStart(() => {
    if (typeof ctx.magicLinks.issue !== 'function' || typeof ctx.notify.send !== 'function') {
      throw new TypeError('Magic link authentication requires identity and notification services')
    }
  })
  ctx.jobs.define(job, payload, async ({ email }, { signal }) => {
    signal.throwIfAborted()
    const issued = await ctx.magicLinks.issue(email)
    if (!issued) return
    signal.throwIfAborted()
    await ctx.notify.send({ to: issued.recipient, locale: issued.locale, template: 'magic-link', data: { url: issued.url } })
  }, { retryLimit: 2, expireInSeconds: 60 })

  ctx.authProviders.register({
    name: 'magic-link', kind: 'primary',
    magicLink: {
      async request(email) { await ctx.jobs.enqueue(job, { email }) },
      redeem: (token, origin) => ctx.magicLinks.redeem(token, origin),
    },
  })
})
