import { nodesInScope } from '@wrongform/builder-core'
import type { RespondentVerified, VerificationChannel } from '../../api/schemas/respondent.js'
import type { PreparedRespondent } from './session-start.js'

type Schema = PreparedRespondent['form']['schema']

export function verificationFieldKey(schema: Schema, channel: VerificationChannel): string | undefined {
  const keys = schema.settings.verification
  const key = keys?.[channel]?.nodeKey
  if (!key || keys?.[channel === 'email' ? 'phone' : 'email']?.nodeKey === key) return undefined
  for (const node of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (node.kind === 'field' && node.key === key && node.logic?.value === undefined) return key
  }
  return undefined
}

export function verifiedFieldValues(schema: Schema, verified: RespondentVerified): Readonly<Record<string, string>> {
  const values: Record<string, string> = {}
  for (const channel of ['email', 'phone'] as const) {
    const value = verified[channel]
    const key = schema.settings.verification?.[channel]?.nodeKey
    if (value !== undefined && key !== undefined) values[key] = value
  }
  return values
}
