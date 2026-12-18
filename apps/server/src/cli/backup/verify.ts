import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePool } from '@wrongform/kernel'
import { readBackupCounts, readBackupLedger, readBackupObjectPages } from './database.js'
import { formatBackupObject } from './manifest.js'
import { restoreVerifiedBackup, withVerifiedBackup } from './restore.js'

const auditResult = v.strictObject({ checked: v.string().regex(/^[1-9][0-9]*$/u), valid: v.boolean() })

export async function verifyBackup(pool: DatabasePool, driver: DatabaseDriver, connection: string, input: string) {
  return withVerifiedBackup(input, async backup => {
    const database = 'wrongform_verify_' + randomBytes(16).toString('hex')
    const target = new URL(connection)
    target.pathname = '/' + database
    await pool.query(`CREATE DATABASE "${database}" TEMPLATE template0`).catch(() => {
      throw new WfError('backup.verify_create', 'The temporary verification database could not be created')
    })
    try {
      const restored = driver({ url: target.href, max: 1 })
      try {
        const result = await restoreVerifiedBackup(restored, target.href, backup)
        const auditChains = await restored.transaction(async tx => {
          await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
          await tx.query('SET LOCAL row_security = off')
          const totals = await readBackupCounts(tx)
          if (!isDeepStrictEqual(totals, backup.manifest.totals)) {
            throw new WfError('backup.verify_counts', 'Restored database counts do not match the manifest')
          }
          const migrations = await readBackupLedger(tx)
          const checksumOrder = (rows: typeof migrations) => rows.map(row => JSON.stringify(row)).sort()
          if (!isDeepStrictEqual(checksumOrder(migrations), checksumOrder(backup.manifest.migrations))) {
            throw new WfError('backup.verify_migrations', 'Restored migration checksums do not match the manifest')
          }
          const inventory = createHash('sha256')
          for await (const rows of readBackupObjectPages(tx)) {
            for (const row of rows) inventory.update(formatBackupObject(row))
          }
          if (inventory.digest('hex') !== backup.manifest.objectsSha256) {
            throw new WfError('backup.verify_objects', 'Restored private object metadata does not match the manifest')
          }
          const [verification] = await tx.query(`
            WITH scopes (tenant_id) AS (
              SELECT NULL::text UNION SELECT id FROM core.tenants
              UNION SELECT tenant_id FROM core.audit_log UNION SELECT tenant_id FROM core.audit_chain
            )
            SELECT count(*)::text AS checked, bool_and(core.audit_chain_first_problem(tenant_id) IS NULL) AS valid
            FROM scopes
          `)
          const audit = auditResult.parse(verification)
          if (!audit.valid) throw new WfError('backup.verify_audit', 'A restored audit chain failed its integrity check')
          return audit.checked
        })
        return { ...result, auditChains, verified: true }
      } finally { await restored.close() }
    } finally {
      await pool.query(`DROP DATABASE "${database}"`).catch(() => {
        throw new WfError('backup.verify_cleanup', 'The temporary verification database could not be removed', { database })
      })
    }
  })
}
