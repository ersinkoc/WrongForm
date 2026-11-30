import { defineServer } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'
import { helloField } from './field.js'
import { greeting, helloGreet } from './greet.js'

type HelloServerContext = Pick<ServerContext, 'fields' | 'functions' | 'hooks' | 'http'> & {
  readonly events: Pick<ServerContext['events'], 'on'>
  readonly log: Pick<ServerContext['log'], 'debug'>
}

export default defineServer((ctx: HelloServerContext) => {
  ctx.fields.register(helloField)
  ctx.functions.register(helloGreet)
  ctx.hooks.on('form.beforePublish', () => undefined)
  ctx.events.on('tenant.created', () => {
    ctx.log.debug({}, 'Hello example observed tenant creation')
  }, { consumer: 'observe-tenant' })
  ctx.http.route('GET', '/hello', () => Response.json({ message: greeting('WrongForm') }), { auth: 'public' })
})
