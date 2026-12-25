import { defineServer } from '@wrongform/plugin-sdk'
import { osmProvider } from './provider.js'

export default defineServer(ctx => { ctx.mapProviders.register(osmProvider) })
