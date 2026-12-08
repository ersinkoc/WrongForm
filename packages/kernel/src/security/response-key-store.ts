import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { generateResponseDataKey } from './envelope.js'
import type { ResponseKeyRing } from './envelope.js'

const maxVersion = 2_147_483_647
const keyVersion = v.number().int().min(1).max(maxVersion)
const storedKey = v.strictObject({
  version: keyVersion, kekRef: v.string(), wrappedKey: v.custom<Uint8Array>(value => value instanceof Uint8Array),
})

const keyColumns = 'version, kek_ref AS "kekRef", wrapped_dek AS "wrappedKey"'

export class TenantResponseKeyStore {
  constructor(private readonly keys: Pick<ResponseKeyRing, 'wrap' | 'unwrap'>) {}

  async current(tx: SqlExecutor, tenantId: string) {
    const scope = tenantIdSchema.parse(tenantId)
    const active = await this.#activeKey(tx, scope)
    if (active) return this.#open(scope, active)
    await this.#lock(tx, scope)
    const created = await this.#activeKey(tx, scope)
    return created ? this.#open(scope, created) : this.#create(tx, scope)
  }

  async forVersion(tx: SqlExecutor, tenantId: string, version: number) {
    const scope = tenantIdSchema.parse(tenantId)
    const [row] = await tx.query(`
      SELECT ${keyColumns} FROM core.encryption_keys WHERE tenant_id = $1 AND version = $2
    `, [scope, keyVersion.parse(version)])
    if (!row) throw new WfError('encryption.key_unavailable', 'The response data key is unavailable')
    return this.#open(scope, row)
  }

  async rotate(tx: SqlExecutor, tenantId: string, expectedVersion?: number) {
    const scope = tenantIdSchema.parse(tenantId)
    await this.#lock(tx, scope)
    if (expectedVersion !== undefined) {
      const expected = keyVersion.parse(expectedVersion)
      const active = await this.#activeKey(tx, scope)
      if (active?.version !== expected) throw new WfError('conflict.response_key_version', 'The active response key version changed or is missing')
      this.#open(scope, active).key.fill(0)
    }
    await tx.query(`
      UPDATE core.encryption_keys SET retired_at = clock_timestamp()
      WHERE tenant_id = $1 AND retired_at IS NULL
    `, [scope])
    return this.#create(tx, scope)
  }

  async #activeKey(tx: SqlExecutor, tenantId: string) {
    const [row] = await tx.query(`
      SELECT ${keyColumns} FROM core.encryption_keys WHERE tenant_id = $1 AND retired_at IS NULL FOR SHARE
    `, [tenantId])
    return row
  }

  async #lock(tx: SqlExecutor, tenantId: string) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('wrongform.encryption-key:' || $1::text, 0))", [tenantId])
  }

  #open(tenantId: string, raw: unknown) {
    const stored = storedKey.safeParse(raw)
    if (!stored.success) throw new WfError('encryption.key_unavailable', 'The response data key is unavailable')
    const { version, ...wrapped } = stored.data
    return { version, key: this.keys.unwrap({ tenantId, version }, wrapped) }
  }

  async #create(tx: SqlExecutor, tenantId: string) {
    const [row] = await tx.query(`SELECT COALESCE(max(version), 0) AS latest FROM core.encryption_keys WHERE tenant_id = $1`, [tenantId])
    const latest = v.number().int().min(0).max(maxVersion).parse(row?.latest)
    if (latest === maxVersion) throw new WfError('encryption.version_exhausted', 'The response data key version limit was reached')
    const version = latest + 1
    const key = generateResponseDataKey()
    const { wrappedKey, kekRef } = this.keys.wrap({ tenantId, version }, key)
    await tx.query(`
      INSERT INTO core.encryption_keys (tenant_id, version, wrapped_dek, kek_ref) VALUES ($1, $2, $3::bytea, $4)
    `, [tenantId, version, wrappedKey, kekRef])
    return { version, key }
  }
}
