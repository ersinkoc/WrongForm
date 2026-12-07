import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { builderChatMessagesSchema, maxBuilderChatMessage } from '@wrongform/builder-core'
import type { BuilderChatMessage } from '@wrongform/builder-core'
import type { FormScope } from '../forms/form-access.js'
import { checkRevision, recordTag, revisionColumn } from '../tenancy/record-revision.js'

const feature = 'builder.chat'
const storedThread = v.strictObject({ id: v.string(), revision: v.string(), messages: builderChatMessagesSchema })
type StoredThread = v.infer<typeof storedThread>

export function builderThreadOwner(scope: FormScope, formId: string) {
  if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A user session is required for saved AI chat')
  return [scope.tenantId, scope.actor.id, formId] as const
}
type Owner = ReturnType<typeof builderThreadOwner>

export function builderThreadTag(owner: Owner, thread?: StoredThread) {
  return recordTag([feature, ...owner, thread?.id, thread?.revision])
}

export async function readBuilderThread(sql: SqlExecutor, owner: Owner) {
  const [record] = await sql.query(`
    SELECT id, ${revisionColumn}, messages FROM core.ai_threads
    WHERE tenant_id = $1 AND user_id = $2 AND subject_id = $3 AND subject_type = 'form' AND feature = $4
    ORDER BY updated_at DESC, id DESC LIMIT 1
  `, [...owner, feature])
  return record ? storedThread.parse(record) : undefined
}

export function requireThreadRoom(thread?: StoredThread) {
  if ((thread?.messages.length ?? 0) >= 200) {
    throw new WfError('validation.ai_thread_limit', 'This AI conversation has reached its message limit')
  }
}

export function builderThreadContext(thread?: StoredThread): readonly BuilderChatMessage[] {
  return thread?.messages.slice(-12).map(message => ({ ...message, content: message.content.slice(0, maxBuilderChatMessage) })) ?? []
}

export async function appendBuilderThread(sql: SqlExecutor, owner: Owner, request: Request, question: string,
  answer: string, signal?: AbortSignal,
) {
  await sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify([feature, ...owner])])
  signal?.throwIfAborted()
  const current = await readBuilderThread(sql, owner)
  checkRevision(request, builderThreadTag(owner, current))
  requireThreadRoom(current)
  const validated = builderChatMessagesSchema.safeParse([
    ...(current?.messages ?? []), { role: 'user', content: question }, { role: 'assistant', content: answer },
  ])
  if (!validated.success) throw new WfError('validation.ai_thread_reply', 'The AI reply could not be saved in the conversation')
  const messages = validated.data
  if (current) {
    await sql.query(`
      UPDATE core.ai_threads SET messages = $5::jsonb, revision = revision + 1, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND user_id = $2 AND subject_id = $3 AND subject_type = 'form' AND feature = $4 AND id = $6
    `, [...owner, feature, messages, current.id])
  } else {
    await sql.query(`
      INSERT INTO core.ai_threads (tenant_id, user_id, subject_id, subject_type, feature, messages, id)
      VALUES ($1, $2, $3, 'form', $4, $5::jsonb, $6)
    `, [...owner, feature, messages, newId('ath')])
  }
  signal?.throwIfAborted()
}
