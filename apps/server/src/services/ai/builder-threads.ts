import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { builderChatMessagesSchema, builderChatThreadSchema, maxBuilderChatMessage } from '@wrongform/builder-core'
import type { BuilderChatMessage } from '@wrongform/builder-core'
import type { FormScope } from '../forms/form-access.js'
import { page } from '../tenancy/pagination.js'
import { checkRevision, recordTag, revisionColumn } from '../tenancy/record-revision.js'

const feature = 'builder.chat'
const storedThread = v.strictObject({ id: v.string(), revision: v.string(), messages: builderChatMessagesSchema })
type StoredThread = v.infer<typeof storedThread>
const threadSummary = builderChatThreadSchema.extend({ updatedAt: v.date() })
const ownership = `tenant_id = $1 AND user_id = $2 AND subject_id = $3 AND subject_type = 'form' AND feature = $4`
const presentation = `id, NULLIF(left(messages->0->>'content', 80), '') AS title, updated_at AS "updatedAt"`

export function builderThreadOwner(scope: FormScope, formId: string) {
  if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A user session is required for saved AI chat')
  return [scope.tenantId, scope.actor.id, formId] as const
}
type Owner = ReturnType<typeof builderThreadOwner>

export function builderThreadTag(owner: Owner, thread?: StoredThread) {
  return recordTag([feature, ...owner, thread?.id, thread?.revision])
}

export async function readBuilderThread(sql: SqlExecutor, owner: Owner, id?: string) {
  const [record] = await sql.query(`
    SELECT id, ${revisionColumn}, messages FROM core.ai_threads
    WHERE ${ownership} AND ($5::text IS NULL OR id = $5)
    ORDER BY updated_at DESC, id DESC LIMIT 1
  `, [...owner, feature, id ?? null])
  if (!record && id !== undefined) throw new WfError('ai_thread.not_found', 'The conversation was not found')
  return record ? storedThread.parse(record) : undefined
}

function readSummary(value: unknown) {
  const { updatedAt, ...record } = threadSummary.parse(value)
  return { ...record, updatedAt: updatedAt.toISOString() }
}

export async function listBuilderThreads(sql: SqlExecutor, owner: Owner, collection: string, after: string | null, limit: number) {
  const [current] = await sql.query(`SELECT ${presentation} FROM core.ai_threads WHERE ${ownership} ORDER BY updated_at DESC, id DESC LIMIT 1`,
    [...owner, feature])
  const rows = await sql.query(`SELECT ${presentation} FROM core.ai_threads
    WHERE ${ownership} AND ($5::text IS NULL OR id < $5) ORDER BY id DESC LIMIT $6`, [...owner, feature, after, limit + 1])
  return { current: current ? readSummary(current) : null, ...page(collection, rows.map(readSummary), limit) }
}

async function lockBuilderThreads(sql: SqlExecutor, owner: Owner) {
  await sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify([feature, ...owner])])
}

export async function startBuilderThread(sql: SqlExecutor, owner: Owner) {
  await lockBuilderThreads(sql, owner)
  const [latest] = await sql.query(`SELECT ${presentation}, jsonb_array_length(messages) AS size
    FROM core.ai_threads WHERE ${ownership} ORDER BY updated_at DESC, id DESC LIMIT 1`, [...owner, feature])
  if (latest?.size === 0) return readSummary({ id: latest.id, title: latest.title, updatedAt: latest.updatedAt })
  const [record] = await sql.query(`INSERT INTO core.ai_threads (tenant_id, user_id, subject_id, subject_type, feature, id)
    VALUES ($1, $2, $3, 'form', $4, $5) RETURNING ${presentation}`, [...owner, feature, newId('ath')])
  return readSummary(record)
}

export function requireThreadRoom(thread?: StoredThread) {
  if ((thread?.messages.length ?? 0) >= 200) {
    throw new WfError('validation.ai_thread_limit', 'This AI conversation has reached its message limit')
  }
}

function words(value: string) {
  return value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
}

function excerpt(value: string) {
  const characters = Array.from(value.trim().replace(/\s+/gu, ' '))
  return characters.length <= 180 ? characters.join('') : characters.slice(0, 179).join('').trimEnd() + '…'
}

export function builderThreadContext(thread: StoredThread | undefined, question: string): readonly BuilderChatMessage[] {
  const messages = thread?.messages ?? []
  const recent = messages.slice(-12).map(message => ({ ...message, content: message.content.slice(0, maxBuilderChatMessage) }))
  if (messages.length <= recent.length) return recent
  const terms = new Set(words(question))
  const older = messages.slice(0, -recent.length).flatMap((message, index) => {
    const reply = messages[index + 1]
    if (message.role !== 'user' || reply?.role !== 'assistant') return []
    const turnWords = new Set([...words(message.content), ...words(reply.content)])
    const matches = [...terms].filter(term => turnWords.has(term)).length
    return [{ index, matches, question: message.content, reply: reply.content }]
  })
  const selected = older.sort((left, right) => right.matches - left.matches || right.index - left.index).slice(0, 6)
    .sort((left, right) => left.index - right.index)
    .map(turn => ({ question: excerpt(turn.question), reply: excerpt(turn.reply) }))
  return [{ role: 'user', content: 'Earlier conversation excerpts\n' + JSON.stringify(selected) }, ...recent]
}

export async function appendBuilderThread(sql: SqlExecutor, owner: Owner, request: Request, question: string,
  answer: string, signal: AbortSignal, id?: string,
) {
  await lockBuilderThreads(sql, owner)
  signal.throwIfAborted()
  const current = await readBuilderThread(sql, owner, id)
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
  signal.throwIfAborted()
}
