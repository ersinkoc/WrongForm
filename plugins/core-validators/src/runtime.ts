import { defineRuntime } from '@wrongform/plugin-sdk/client'
import { registerValidators } from './rules.js'

export default defineRuntime(registerValidators)
