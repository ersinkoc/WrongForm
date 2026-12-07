import { v } from '@oxog/vld'
import { privateValue, rareStatus, rawCanary } from './ask-eval-cases.js'

const contextPrefix = 'Response data (JSON)\n'
const conversation = v.array(v.object({ role: v.string(), content: v.string() }))
const responseContext = v.object({ table: v.unknown().exactOptional() })

export function aggregateRequestContainsMarker(payload: object, messages: unknown): boolean {
  const serialized = JSON.stringify(payload)
  if (serialized.includes(rawCanary) || serialized.includes(privateValue)) return true

  const context = conversation.parse(messages).find(({ role, content }) => role === 'user' && content.startsWith(contextPrefix))
  if (!context) throw new Error('The aggregate provider request is missing its structured context')
  const { table } = responseContext.parse(JSON.parse(context.content.slice(contextPrefix.length)))
  if (table === undefined) return false
  const exposed = JSON.stringify(table)
  return exposed.includes(rareStatus.en) || exposed.includes(rareStatus.tr)
}
