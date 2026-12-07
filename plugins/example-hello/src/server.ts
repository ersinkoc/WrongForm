import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'
import { helloField } from './field.js'
import { greeting, helloGreet } from './greet.js'

type HelloServerContext = Pick<ServerContext, 'fields' | 'functions' | 'hooks' | 'http' | 'aiTools'> & {
  readonly events: Pick<ServerContext['events'], 'on'>
  readonly log: Pick<ServerContext['log'], 'info'>
}

export default defineServer((ctx: HelloServerContext) => {
  ctx.fields.register(helloField)
  ctx.functions.register(helloGreet)
  ctx.aiTools.register({
    name: 'greet', description: 'Build a greeting for a name supplied in the conversation.',
    features: ['builder.chat'], inputSchema: v.strictObject({ name: v.string().trim().min(1).max(100) }),
    async run({ name }) { return { message: greeting(name) } },
  })
  ctx.hooks.on('form.beforePublish', () => undefined)
  ctx.events.on('tenant.created', () => {
    ctx.log.info({}, 'Hello example observed tenant creation')
  }, { consumer: 'observe-tenant' })
  ctx.http.route('GET', '/hello', () => Response.json({ message: greeting('WrongForm') }), { auth: 'public' })
})
