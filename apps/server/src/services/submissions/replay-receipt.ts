import { v } from '@oxog/vld'
import type { InstallationKeySource } from '@wrongform/kernel'
import { installationKeys, WfError } from '@wrongform/kernel'
import { storedSubmissionReceiptSchema } from '../../api/schemas/respondent.js'
import { canonicalJsonHash } from '../canonical-json.js'

const wrappedReceipt = v.strictObject({ ciphertext: v.string().min(1).regex(/^[A-Za-z0-9_-]+$/u), keyVersion: v.number().int().positive() })
export const replayReceiptSchema = v.union([storedSubmissionReceiptSchema, wrappedReceipt])
export type SubmissionReceipt = v.infer<typeof storedSubmissionReceiptSchema>
type ReplayReceipt = v.infer<typeof replayReceiptSchema>
type ReceiptScope = { readonly tenantId: string; readonly actorId: string }

function address({ tenantId, actorId }: ReceiptScope, key: string) {
  return { tenantId, owner: 'core-submission-receipt', name: canonicalJsonHash([actorId, key]) }
}

export function createReplayReceiptProtection(masterKey: InstallationKeySource) {
  const keys = installationKeys(masterKey).secrets
  return {
    encrypt(scope: ReceiptScope, key: string, receipt: SubmissionReceipt): ReplayReceipt {
      const { ciphertext, keyVersion } = keys.encrypt(address(scope, key), JSON.stringify(receipt))
      return { ciphertext: Buffer.from(ciphertext).toString('base64url'), keyVersion }
    },
    read(scope: ReceiptScope, key: string | null, receipt: ReplayReceipt): SubmissionReceipt {
      if (!('ciphertext' in receipt)) return receipt
      if (key === null) throw new WfError('db.invalid_creation_request', 'The stored submission receipt is unavailable')
      try {
        return storedSubmissionReceiptSchema.parse(JSON.parse(keys.decrypt(address(scope, key), Buffer.from(receipt.ciphertext, 'base64url'), receipt.keyVersion)))
      } catch {
        throw new WfError('db.invalid_creation_request', 'The stored submission receipt is unavailable')
      }
    },
  }
}
