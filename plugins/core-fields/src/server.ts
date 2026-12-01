import { defineServer } from '@wrongform/plugin-sdk'
import { registerCoreFields } from './register.js'

export default defineServer(registerCoreFields)
