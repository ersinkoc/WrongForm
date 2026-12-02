import { defineServer } from '@wrongform/plugin-sdk'
import { registerValidators } from './rules.js'

export default defineServer(registerValidators)
