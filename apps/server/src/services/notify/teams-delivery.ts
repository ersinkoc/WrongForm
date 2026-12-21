import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { EventConsumers, SecretStore, SqlExecutor, WrongformKernel } from '@wrongform/kernel'

const pluginId = 'notify-teams'
export const teamsChannelName = `${pluginId}/channel`
const routes = [
  { consumer: 'notify-teams-submission', event: 'submission.created', subject: 'submission', setting: 'submissionNotices', template: 'submission-created' },
  { consumer: 'notify-teams-task-created', event: 'workflow.task.created', subject: 'workflow_task', setting: 'taskNotices', template: 'task-assigned' },
  { consumer: 'notify-teams-task-reassigned', event: 'workflow.task.reassigned', subject: 'workflow_task', setting: 'taskNotices', template: 'task-assigned' },
] as const
export const teamsDeliveryConsumers = routes.map(({ consumer }) => `core.${consumer}`)
const settings = v.object({ submissionNotices: v.boolean().default(false), taskNotices: v.boolean().default(false) })
const submission = v.object({ number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
const task = v.object({ runId: v.string().min(1) })
type Provider = NonNullable<ReturnType<WrongformKernel['registries']['notifyChannels']['get']>>

export interface TeamsDelivery {
  readonly provider: () => Provider | undefined
  readonly secrets: Pick<SecretStore, 'getWithin'>
}

async function teamsSettings(tx: SqlExecutor, tenantId: string, lock: boolean) {
  const [row] = await tx.query(`
    SELECT preference.config FROM core.tenant_plugins AS preference
    JOIN core.effective_tenant_plugins($1) AS active USING (plugin_id)
    WHERE preference.tenant_id = $1 AND preference.plugin_id = $2 AND preference.enabled
    ${lock ? 'FOR SHARE OF preference' : ''}
  `, [tenantId, pluginId])
  return row && settings.parse(row.config)
}

async function prepareTeamsSender(channel: Provider, secrets: TeamsDelivery['secrets'], tx: SqlExecutor, tenantId: string) {
  const webhookUrl = await secrets.getWithin(tx, { tenantId, owner: pluginId, name: 'webhook-url' })
  const config = channel.configSchema.safeParse({ webhookUrl })
  const recipient = channel.recipientSchema.safeParse('channel')
  if (!config.success || !recipient.success) return
  return (template: string, data: Readonly<Record<string, unknown>>, signal: AbortSignal) =>
    channel.send({ template, locale: 'en', data, to: recipient.data }, config.data, { tenantId, signal })
}

export async function activeTeamsWorkflowChannel(delivery: TeamsDelivery | undefined, tx: SqlExecutor, tenantId: string, lock = false) {
  const channel = delivery?.provider()
  if (!delivery || !channel || !await teamsSettings(tx, tenantId, lock)) return
  return prepareTeamsSender(channel, delivery.secrets, tx, tenantId)
}

export function registerTeamsDelivery({ consumers, provider, secrets }: TeamsDelivery & { readonly consumers: EventConsumers }) {
  for (const { consumer, event, subject, setting, template } of routes) {
    consumers.registerCore(event, consumer, async (envelope, { transaction, auditTransaction = transaction, signal }) => {
      const { tenantId } = envelope
      if (!tenantId || envelope.subject.type !== subject) return
      const channel = provider()
      if (!channel) return
      if (!(await teamsSettings(auditTransaction, tenantId, true))?.[setting]) return

      const data = template === 'submission-created'
        ? { submissionId: envelope.subject.id, ...submission.parse(envelope.data) }
        : { taskId: envelope.subject.id, ...task.parse(envelope.data) }
      const send = await prepareTeamsSender(channel, secrets, auditTransaction, tenantId)
      if (!send) {
        throw new WfError('validation.notification', 'Teams notification is missing valid delivery configuration')
      }
      signal.throwIfAborted()
      await send(template, data, signal)
    })
  }
}
