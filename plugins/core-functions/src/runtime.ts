import { defineRuntime } from '@wrongform/plugin-sdk/client'
import { registerStandardFunctions } from './register.js'

export default defineRuntime(registerStandardFunctions)
