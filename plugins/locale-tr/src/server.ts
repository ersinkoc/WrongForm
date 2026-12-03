import { defineServer } from '@wrongform/plugin-sdk'
import { registerIdentifiers } from './contributions.js'

export default defineServer(registerIdentifiers)
