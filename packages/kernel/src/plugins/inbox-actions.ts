import { v } from '@oxog/vld'
import { textSchema } from '@wrongform/schema'
import type { InboxActionDef, ServerContext } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import { permissionCatalog } from '../permissions/authorization.js'

export const inboxActionNameSchema = v.string().regex(/^[a-z][a-z0-9._-]{0,79}$/u)
const identity = v.object({
  name: inboxActionNameSchema, label: textSchema, icon: v.string().min(1).max(64),
  permission: v.enum(permissionCatalog), scope: v.enum(['single', 'bulk', 'both']),
})
const result = v.strictObject({ message: textSchema.exactOptional() })
export type InboxAction = v.infer<typeof identity> & {
  readonly describeParams?: () => unknown
  execute(submissionIds: readonly string[], raw: unknown): Promise<v.infer<typeof result>>
}

export function bindInboxAction<Params>(definition: InboxActionDef<Params>, getContext: () => ServerContext): InboxAction {
  const validated = identity.safeParse(definition)
  if (!validated.success || typeof definition.run !== 'function'
    || (definition.paramsSchema && typeof definition.paramsSchema.safeParse !== 'function')) {
    throw new WfError('plugin.invalid_contribution', 'Expected a named inbox action with a permission and a scope')
  }
  const { paramsSchema, run } = definition
  return {
    ...validated.data,
    ...(paramsSchema && { describeParams: () => paramsSchema.toJSONSchema({ unrepresentable: 'any' }) }),
    async execute(submissionIds, raw) {
      const context = getContext()
      let params: Params
      if (paramsSchema) {
        const parsed = paramsSchema.safeParse(raw)
        if (!parsed.success) throw new WfError('validation.inbox_action_params', 'Invalid inbox action parameters')
        params = parsed.data
      } else {
        // Actions without a parameter schema receive the original JSON input.
        params = raw as Params
      }
      const response = result.safeParse(await run({ submissionIds, params }, context))
      if (!response.success) throw new WfError('plugin.invalid_result', 'The inbox action did not return a valid result')
      return response.data
    },
  }
}
