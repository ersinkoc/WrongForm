import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  const { totp } = ctx
  const remove = totp.remove?.bind(totp)
  ctx.authProviders.register({
    name: 'totp', kind: 'mfa',
    totp: {
      setup: proof => totp.setup(proof),
      confirm: (proof, code) => totp.confirm(proof, code),
      verify: (proof, challengeId, response) => totp.verify(proof, challengeId, response),
      ...(remove && { remove }),
    },
  })
})
