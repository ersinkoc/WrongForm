import { v } from '@oxog/vld'
import type { EventData, JobContext, JobDefinitionOptions, JobHandler } from '@wrongform/plugin-sdk'
import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'

const nameSchema = v.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
const optionsSchema = v.strictObject({
  retryLimit: v.number().int().min(0).max(2_147_483_647).exactOptional(),
  expireInSeconds: v.number().int().min(1).max(1_209_600).exactOptional(),
  cron: v.string().trim().min(1).exactOptional(),
})
const jsonInput = v.json<EventData>()

export interface JobOwner {
  readonly id: string
  readonly trust: 'core' | 'platform'
}

export interface JobDefinition {
  readonly name: string
  readonly queueName: string
  readonly trust: JobOwner['trust']
  readonly options: JobDefinitionOptions
  checkInput(input: unknown): EventData
  execute(input: unknown, context: JobContext): Promise<void>
}

export function createJobDefinition<Payload>(
  owner: JobOwner,
  name: string,
  schema: v.Schema<Payload, unknown, unknown>,
  handler: JobHandler<Payload>,
  options: JobDefinitionOptions = {},
): JobDefinition {
  const parsed = optionsSchema.safeParse(options)
  if (!parsed.success || !pluginIdSchema.safeParse(owner.id).success || !nameSchema.safeParse(name).success ||
      typeof schema?.safeParse !== 'function' || typeof handler !== 'function') {
    throw new WfError('job.invalid_definition', 'Invalid job owner, name, schema, handler or options')
  }
  const { retryLimit, expireInSeconds, cron } = parsed.data
  if (cron !== undefined && !schema.safeParse({}).success) {
    throw new WfError('job.invalid_cron_payload', 'Cron jobs need a schema that accepts an empty object')
  }

  function parse(input: unknown): Payload {
    const result = schema.safeParse(input)
    if (!result.success) throw new WfError('job.invalid_payload', 'Job data does not match its schema')
    return result.data
  }

  return Object.freeze({
    name, queueName: `${owner.id}.${name}`, trust: owner.trust,
    options: Object.freeze({
      ...(retryLimit === undefined ? {} : { retryLimit }),
      ...(expireInSeconds === undefined ? {} : { expireInSeconds }),
      ...(cron === undefined ? {} : { cron }),
    }),
    checkInput(input) {
      const result = jsonInput.safeParse(input)
      if (!result.success) throw new WfError('job.invalid_payload', 'Job data must be valid JSON')
      const snapshot = structuredClone(result.data)
      parse(structuredClone(snapshot))
      return snapshot
    },
    async execute(input, context) {
      await handler(parse(input), context)
    },
  } satisfies JobDefinition)
}
