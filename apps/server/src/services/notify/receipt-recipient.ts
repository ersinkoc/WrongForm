import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'

const email = v.email()

function emailFieldValue(schema: FormSchema, values: Readonly<Record<string, unknown>>, field: string) {
  for (const published of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (published.kind === 'field' && published.key === field && published.type === 'core-fields/email') {
      return Object.hasOwn(values, field) ? values[field] : undefined
    }
  }
}

export function receiptRecipient(schema: FormSchema, values: Readonly<Record<string, unknown>>, respondentEmail: string | null,
  verifiedEmail: string | null | undefined) {
  const settings = schema.settings.notifications?.respondentReceipt
  if (!settings?.enabled) return
  const candidate = settings.emailKey === undefined ? respondentEmail : emailFieldValue(schema, values, settings.emailKey)
  const address = email.safeParse(candidate).data
  return { settings, address, verified: address !== undefined && verifiedEmail?.toLowerCase() === address.toLowerCase() }
}
