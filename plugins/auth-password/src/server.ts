import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  ctx.authProviders.register({
    name: 'password', kind: 'primary',
    password: { verify: credentials => ctx.passwords.verify(credentials) },
  })
})
