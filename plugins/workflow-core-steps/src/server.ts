import { defineServer } from '@wrongform/plugin-sdk'
import { conditionStep, joinStep, parallelStep, waitStep } from './control.js'

export default defineServer(ctx => {
  ctx.workflowSteps.register(conditionStep)
  ctx.workflowSteps.register(joinStep)
  ctx.workflowSteps.register(parallelStep)
  ctx.workflowSteps.register(waitStep)
})
