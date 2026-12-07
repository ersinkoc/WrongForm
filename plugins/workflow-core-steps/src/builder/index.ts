import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { settings } from './settings.js'

export default defineBuilder(ctx => {
  for (const [name, component] of Object.entries(settings)) ctx.workflowSteps.register({ name, component })
})
