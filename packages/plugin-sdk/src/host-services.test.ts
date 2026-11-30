import { v } from '@oxog/vld'
import { expect, expectTypeOf, test } from 'vitest'
import { defineServer } from './index.js'

test('types plugin routes and phase-one auth providers from their body schemas', () => {
  const setup = defineServer(ctx => {
    ctx.http.route('POST', '/messages', (request, route) => {
      expectTypeOf(request).toEqualTypeOf<Request>()
      expectTypeOf(route.body.message).toBeString()
      expectTypeOf(route.tenantId).toEqualTypeOf<string | null>()
      return Response.json({ status: 'accepted' })
    }, { auth: 'admin', permission: 'messages:write', bodySchema: v.strictObject({ message: v.string() }) })
    ctx.authProviders.register({
      name: 'fixture-login', kind: 'primary', loginUi: 'form',
      configSchema: v.strictObject({ enabled: v.boolean().default(false) }),
      routes(registrar) {
        registrar.route('POST', '/login', (_request, { body }) => {
          expectTypeOf(body.email).toBeString()
          return Response.json({ accepted: body.email.length > 0 })
        }, { auth: 'public', bodySchema: v.strictObject({ email: v.string() }) })
      },
    })
    ctx.authProviders.register({
      name: 'fixture-password', kind: 'primary',
      password: { verify: credentials => {
        expectTypeOf(credentials.email).toBeString()
        return ctx.passwords.verify(credentials)
      } },
    })
    ctx.log.info({ pluginId: ctx.plugin.id }, 'Plugin fixture initialized')
    ctx.lifecycle.onStart(async () => {
      await ctx.withTenant('tnt_scope', () => ctx.db.transaction(sql => sql`SELECT ${'fixture'}`))
    })
  })
  expect(typeof setup).toBe('function')
})
