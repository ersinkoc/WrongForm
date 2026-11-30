import { defineBuilder } from '@wrongform/plugin-sdk/client'
import type { BuilderContext } from '@wrongform/plugin-sdk/client'

export default defineBuilder((ctx: Pick<BuilderContext, 'palette'>) => {
  ctx.palette.add({ type: 'example-hello/hello', group: 'basic' })
})
