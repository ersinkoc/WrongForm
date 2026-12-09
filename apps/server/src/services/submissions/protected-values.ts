import type { FormSchema } from '@wrongform/builder-core'
import { decryptResponseValues, encryptResponseValues, formValuesSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantResponseKeyStore } from '@wrongform/kernel'
import { v } from '@oxog/vld'
import { openVerifiedContacts } from '../respondent/verified-contact.js'
import type { StoredVerifiedContacts, VerifiedContactScope } from '../respondent/verified-contact.js'
import { projectedFields } from './submission-fields.js'
import { mergeProtectedResponseValues, partitionResponseValues, protectedResponseEventValues } from './sensitive.js'

type Values = v.infer<typeof formValuesSchema>
interface ResponseAddress {
  readonly tenantId: string
  readonly submissionId: string
}

export interface StoredResponseValues {
  readonly values: Values
  readonly encryptedValues: Uint8Array | null
  readonly keyVersion: number | null
  readonly protectedEmailHashes?: readonly string[]
}

type EmailHash = (tenantId: string, normalizedEmail: string) => string
const emailValue = v.string().trim().toLowerCase().email()

function protectedEmails(schema: FormSchema, values: Values, tenantId: string, hash: EmailHash) {
  const hashes = new Set<string>()
  for (const { node, value } of projectedFields(schema, values)) {
    if (!node.sensitive || node.type !== 'core-fields/email') continue
    const email = emailValue.safeParse(value)
    if (email.success) hashes.add(hash(tenantId, email.data))
  }
  return [...hashes].sort()
}

type ProtectedResponseValues = StoredResponseValues & { readonly eventValues: Values }

export function createProtectedResponseValues(keys: Pick<TenantResponseKeyStore, 'current' | 'forVersion'>, emailHash?: EmailHash) {
  return {
    openVerifiedContacts(tx: SqlExecutor, scope: VerifiedContactScope, contacts: StoredVerifiedContacts) {
      return openVerifiedContacts(tx, scope, contacts, keys)
    },
    async seal(tx: SqlExecutor, address: ResponseAddress, schema: FormSchema, values: Values,
      keyOptions?: { readonly create: false }): Promise<ProtectedResponseValues> {
      const { plain, sensitive } = partitionResponseValues(schema, values)
      const matching = emailHash ? { protectedEmailHashes: protectedEmails(schema, sensitive, address.tenantId, emailHash) } : {}
      if (Object.keys(sensitive).length === 0) return { values: plain, encryptedValues: null, keyVersion: null, eventValues: plain, ...matching }
      const { version, key } = await keys.current(tx, address.tenantId, keyOptions)
      try {
        return {
          values: plain, keyVersion: version,
          encryptedValues: encryptResponseValues(key, { ...address, version }, sensitive),
          eventValues: protectedResponseEventValues(schema, plain, sensitive), ...matching,
        }
      } finally { key.fill(0) }
    },
    async open(tx: SqlExecutor, address: ResponseAddress, schema: FormSchema, storage: StoredResponseValues): Promise<Values> {
      const { values, encryptedValues, keyVersion } = storage
      if (encryptedValues === null && keyVersion === null) return values
      if (encryptedValues === null || keyVersion === null) throw new WfError('encryption.invalid_ciphertext', 'The response encryption row is incomplete')
      const { key } = await keys.forVersion(tx, address.tenantId, keyVersion)
      try {
        const sensitive = decryptResponseValues(key, { ...address, version: keyVersion }, encryptedValues)
        return mergeProtectedResponseValues(schema, values, sensitive)
      } finally { key.fill(0) }
    },
  }
}
