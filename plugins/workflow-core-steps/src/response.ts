import { v } from '@oxog/vld'
import { workflowAssigneeSchema, workflowDataKeySchema, workflowFormValuesSchema } from '@wrongform/plugin-sdk'
import type { WorkflowStepDef } from '@wrongform/plugin-sdk'

const statusConfig = v.strictObject({ status: v.string().min(1).max(64) })
const tagConfig = v.array(v.string().trim().min(1).max(64)).max(32)
const tagsConfig = v.strictObject({ add: tagConfig, remove: tagConfig })
const assignConfig = v.strictObject({ assignee: workflowAssigneeSchema })
const valuesConfig = v.strictObject({ values: v.record(workflowDataKeySchema, v.string().min(1)) })
const done = { complete: { outcome: 'done' } } as const

export const setStatusStep = {
  name: 'set-status', label: { en: 'Set status', tr: 'Durumu değiştir' }, category: 'automatic', icon: 'flag',
  configSchema: statusConfig, defaultConfig: { status: 'new' }, outcomes: ['done'],
  async enter({ config, services, submission }) {
    if (config.status !== submission.status) await services.submissions.update(submission.id, { status: config.status })
    return done
  },
} satisfies WorkflowStepDef<v.infer<typeof statusConfig>>

export const setTagsStep = {
  name: 'set-tags', label: { en: 'Change tags', tr: 'Etiketleri değiştir' }, category: 'automatic', icon: 'tags',
  configSchema: tagsConfig, defaultConfig: { add: [], remove: [] }, outcomes: ['done'],
  async enter({ config, services, submission }) {
    const remove = new Set(config.remove)
    const tags = [...new Set([...submission.tags.filter(tag => !remove.has(tag)), ...config.add])]
    if (tags.length !== submission.tags.length || tags.some((tag, index) => tag !== submission.tags[index])) {
      await services.submissions.update(submission.id, { tags })
    }
    return done
  },
} satisfies WorkflowStepDef<v.infer<typeof tagsConfig>>

export const assignStep = {
  name: 'assign', label: { en: 'Assign response', tr: 'Yanıtı ata' }, category: 'automatic', icon: 'user-check',
  configSchema: assignConfig, defaultConfig: { assignee: { kind: 'submitter' } }, outcomes: ['done'],
  async enter(ctx) {
    const recipients = await ctx.resolveAssignees(ctx.config.assignee)
    const recipient = recipients[0]
    if (recipients.length !== 1 || recipient?.kind !== 'user') throw new RangeError('workflow.invalid_assignee')
    if (ctx.submission.assigneeId !== recipient.userId) {
      await ctx.services.submissions.update(ctx.submission.id, { assigneeId: recipient.userId })
    }
    return done
  },
} satisfies WorkflowStepDef<v.infer<typeof assignConfig>>

export const setValuesStep = {
  name: 'set-values', label: { en: 'Set response values', tr: 'Yanıt alanlarını güncelle' }, category: 'automatic', icon: 'list-pen',
  configSchema: valuesConfig, defaultConfig: { values: {} }, outcomes: ['done'],
  async enter(ctx) {
    const entries = Object.entries(ctx.config.values)
    if (!entries.length) return done
    const values = workflowFormValuesSchema.safeParse(Object.fromEntries(entries.map(([key, source]) => [key, ctx.evaluate(source)])))
    if (!values.success) throw new RangeError('workflow.invalid_values')
    await ctx.services.submissions.update(ctx.submission.id, { values: values.data })
    return done
  },
} satisfies WorkflowStepDef<v.infer<typeof valuesConfig>>
