import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

const configSchema = v.strictObject({ root: v.string().min(1) })

export default defineServer(ctx => {
  ctx.storage.register({ name: 'local', configSchema, create({ root }) {
    const { createLocal } = ctx.storage
    if (!createLocal) throw new Error('The host local storage driver is unavailable')
    return createLocal(root)
  } })
})
