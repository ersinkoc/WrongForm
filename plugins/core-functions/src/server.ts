import { defineServer } from '@wrongform/plugin-sdk'
import { registerStandardFunctions } from './register.js'

export default defineServer(registerStandardFunctions)
