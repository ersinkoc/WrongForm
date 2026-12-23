import { appendAudit, installationKeys, TenantResponseKeyStore } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource } from '@wrongform/kernel'

export function rotateResponseKey(database: Pick<DatabasePools, 'withTenant'>, masterKey: InstallationKeySource, tenantId: string, expectedVersion: number) {
  const keys = new TenantResponseKeyStore(installationKeys(masterKey).responses)
  return database.withTenant(tenantId, async tx => {
    const { version, key } = await keys.rotate(tx, tenantId, expectedVersion)
    key.fill(0)
    await appendAudit(tx, {
      tenantId, actor: { type: 'system', id: null }, action: 'submission.encryption_key_rotated',
      subject: { type: 'tenant', id: tenantId }, data: { previousVersion: expectedVersion, keyVersion: version },
    })
    return { tenantId, keyVersion: version }
  })
}
