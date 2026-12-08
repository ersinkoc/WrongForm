import type { FormSchema } from '@wrongform/builder-core'
import { decryptResponseValues, encryptResponseValues, formValuesSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantResponseKeyStore } from '@wrongform/kernel'
import type { v } from '@oxog/vld'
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
}

type ProtectedResponseValues = StoredResponseValues & { readonly eventValues: Values }

export function createProtectedResponseValues(keys: Pick<TenantResponseKeyStore, 'current' | 'forVersion'>) {
  return {
    async seal(tx: SqlExecutor, address: ResponseAddress, schema: FormSchema, values: Values): Promise<ProtectedResponseValues> {
      const { plain, sensitive } = partitionResponseValues(schema, values)
      if (Object.keys(sensitive).length === 0) return { values: plain, encryptedValues: null, keyVersion: null, eventValues: plain }
      const { version, key } = await keys.current(tx, address.tenantId)
      try {
        return {
          values: plain, keyVersion: version,
          encryptedValues: encryptResponseValues(key, { ...address, version }, sensitive),
          eventValues: protectedResponseEventValues(schema, plain, sensitive),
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
