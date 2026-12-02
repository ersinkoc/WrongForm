import { defineServer } from '@wrongform/plugin-sdk'
import { registerDisplayFields } from './fields.js'

export default defineServer(registerDisplayFields)
