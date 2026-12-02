import { defineServer } from '@wrongform/plugin-sdk'
import { registerPhones } from './phones.js'

export default defineServer(ctx => registerPhones(ctx.locales))
