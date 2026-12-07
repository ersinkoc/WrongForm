import { v } from '@oxog/vld'
import { durationMilliseconds, workflowStepIdSchema } from '@wrongform/plugin-sdk'
import type { WorkflowStepDef } from '@wrongform/plugin-sdk'

const emptyConfig = v.strictObject({})
const branchesSchema = v.array(workflowStepIdSchema).min(2)
  .refine(branches => new Set(branches).size === branches.length, 'Choose distinct branches.')
const parallelConfig = v.strictObject({ branches: branchesSchema })
const joinConfig = v.strictObject({ mode: v.enum(['all', 'any']), branches: branchesSchema })
const durationSchema = v.string().refine(value => {
  try {
    durationMilliseconds(value)
    return true
  } catch {
    return false
  }
}, 'Enter an ISO duration.')
const clockTimeSchema = v.iso.datetime({ offset: true })
const waitConfig = v.union([v.strictObject({ duration: durationSchema }), v.strictObject({ until: v.string().min(1) })])
const defaultBranches = ['st_branch_1', 'st_branch_2']

export const conditionStep = {
  name: 'condition', label: { en: 'Condition', tr: 'Koşul' }, icon: 'split', category: 'control',
  configSchema: emptyConfig, defaultConfig: {}, outcomes: ['true', 'false'],
  async enter(ctx) {
    const matched = ctx.step.transitions.some(transition =>
      transition.on === 'true' && (transition.when === undefined || ctx.evaluate(transition.when) === true))
    return { complete: { outcome: matched ? 'true' : 'false' } }
  },
} satisfies WorkflowStepDef<v.infer<typeof emptyConfig>>

export const parallelStep = {
  name: 'parallel', label: { en: 'Parallel branches', tr: 'Paralel dallar' }, icon: 'split', category: 'control',
  configSchema: parallelConfig, defaultConfig: { branches: defaultBranches }, outcomes: [],
  branches: ({ branches }) => ({ parallel: branches }),
  async enter({ config }) { return { fork: { branches: config.branches } } },
} satisfies WorkflowStepDef<v.infer<typeof parallelConfig>>

export const joinStep = {
  name: 'join', label: { en: 'Join branches', tr: 'Dalları birleştir' }, icon: 'merge', category: 'control',
  configSchema: joinConfig, defaultConfig: { mode: 'all', branches: defaultBranches }, outcomes: ['done'],
  branches: ({ branches }) => ({ join: branches }),
  async enter({ config }) { return { join: config } },
} satisfies WorkflowStepDef<v.infer<typeof joinConfig>>

export const waitStep = {
  name: 'wait', label: { en: 'Wait', tr: 'Bekle' }, icon: 'clock', category: 'control',
  configSchema: waitConfig, defaultConfig: { duration: 'PT24H' }, outcomes: ['done'], canWait: true,
  async enter(ctx) {
    const value = 'duration' in ctx.config ? ctx.afterDuration(ctx.config.duration) : ctx.evaluate(ctx.config.until)
    const parsed = clockTimeSchema.safeParse(value)
    const at = parsed.success ? Date.parse(parsed.data) : Number.NaN
    if (!Number.isFinite(at)) throw new RangeError('workflow.invalid_wait_time')
    if (at <= Date.parse(ctx.now)) return { complete: { outcome: 'done' } }
    return { wait: { timers: [{ name: 'resume', at: new Date(at).toISOString() }] } }
  },
  async onTimer(_ctx, timer) {
    if (timer.name === 'resume') return { complete: { outcome: 'done' } }
  },
} satisfies WorkflowStepDef<v.infer<typeof waitConfig>>
