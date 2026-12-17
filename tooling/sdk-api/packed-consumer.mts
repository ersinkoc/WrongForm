import { defineServer, type ServerContext } from '@wrongform/plugin-sdk'
import { defineBuilder, definePrint, defineRuntime, type BuilderContext, type PrintContext, type RuntimeContext } from '@wrongform/plugin-sdk/client'

const server = (ctx: ServerContext) => ctx.lifecycle.onStart(() => {})
const runtime = (ctx: RuntimeContext) => ctx.locales.registerMessages('en', { title: 'Release fixture' })
const builder = (ctx: BuilderContext) => ctx.palette.add({ type: 'fixture/text', group: 'fixture' })
const print = (ctx: PrintContext) => ctx.fields.registerPrinter('text', () => null)

if (defineServer(server) !== server || defineRuntime(runtime) !== runtime
  || defineBuilder(builder) !== builder || definePrint(print) !== print) {
  throw new Error('SDK entry helpers must preserve the plugin setup functions')
}
