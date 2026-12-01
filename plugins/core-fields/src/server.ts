import { defineServer } from '@wrongform/plugin-sdk'
import { registerTextFields } from './register.js'

export default defineServer(registerTextFields)
