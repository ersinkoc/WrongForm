import { defineRuntime } from '@wrongform/plugin-sdk/client'
import { registerPhones } from './phones.js'

export default defineRuntime(ctx => registerPhones(ctx.locales))
