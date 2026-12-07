import { v } from '@oxog/vld'
import { nodeIdSchema } from './validators.js'

const revision = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const expression = v.string().min(1).max(2_000)
export const aiRuleRequest = v.strictObject({
  nodeId: nodeIdSchema, setting: v.enum(['visible', 'required', 'enabled', 'readonly']), rev: revision,
  instruction: v.string().trim().min(1).max(2_000),
})
export const aiRuleProposal = v.strictObject({ rev: revision, expression, explanation: v.string().min(1) })
export type AiRuleRequest = v.infer<typeof aiRuleRequest>
export type AiRuleProposal = v.infer<typeof aiRuleProposal>
