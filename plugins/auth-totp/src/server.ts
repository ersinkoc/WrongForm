import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  ctx.authProviders.register({
    name: 'totp', kind: 'mfa',
    totp: {
      setup: proof => ctx.totp.setup(proof),
      confirm: (proof, code) => ctx.totp.confirm(proof, code),
      verify: (proof, challengeId, response) => ctx.totp.verify(proof, challengeId, response),
    },
  })
})
