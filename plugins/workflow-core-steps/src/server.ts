import { defineServer } from '@wrongform/plugin-sdk'
import { conditionStep, joinStep, parallelStep, waitStep } from './control.js'
import { approvalStep, reviewStep, taskStep } from './human.js'
import { assignStep, setStatusStep, setTagsStep, setValuesStep } from './response.js'
import { aiClassifyStep, generateDocumentStep, notifyStep, webhookStep } from './operations.js'

export default defineServer(ctx => {
  ctx.workflowSteps.register(conditionStep)
  ctx.workflowSteps.register(joinStep)
  ctx.workflowSteps.register(parallelStep)
  ctx.workflowSteps.register(waitStep)
  ctx.workflowSteps.register(approvalStep)
  ctx.workflowSteps.register(reviewStep)
  ctx.workflowSteps.register(taskStep)
  ctx.workflowSteps.register(assignStep)
  ctx.workflowSteps.register(setStatusStep)
  ctx.workflowSteps.register(setTagsStep)
  ctx.workflowSteps.register(setValuesStep)
  ctx.workflowSteps.register(aiClassifyStep)
  ctx.workflowSteps.register(generateDocumentStep)
  ctx.workflowSteps.register(notifyStep)
  ctx.workflowSteps.register(webhookStep)
})
