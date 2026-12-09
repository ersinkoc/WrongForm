import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { checkDataKey, generateResponseDataKey } from './envelope.js'
import type { DataKeyScope, WrappedResponseKey } from './envelope.js'

const maxVersion = 2_147_483_647
const keyVersion = v.number().int().min(1).max(maxVersion)
const wrappedResponseKey = v.strictObject({
  kekRef: v.string().min(1), wrappedKey: v.custom<Uint8Array>(value => value instanceof Uint8Array && value.length > 0),
})
const storedKey = wrappedResponseKey.extend({ version: keyVersion })

export const responseKeyCheckSchema = v.discriminatedUnion('status', [
  v.strictObject({ status: v.literal('ready'), version: keyVersion }),
  v.strictObject({ status: v.literal('uninitialized') }),
  v.strictObject({ status: v.literal('unavailable') }),
])

const keyColumns = 'version, kek_ref AS "kekRef", wrapped_dek AS "wrappedKey"'

export interface ResponseKeyProtector {
  wrap(scope: DataKeyScope, key: Uint8Array, transaction: SqlExecutor): WrappedResponseKey | Promise<WrappedResponseKey>
  unwrap(scope: DataKeyScope, wrapped: WrappedResponseKey, transaction: SqlExecutor): Uint8Array | Promise<Uint8Array>
}

export class TenantResponseKeyStore {
  constructor(private readonly keys: ResponseKeyProtector) {}

  async current(tx: SqlExecutor, tenantId: string, options?: { readonly create: false }) {
    const scope = tenantIdSchema.parse(tenantId)
    const active = await this.#activeKey(tx, scope)
    if (active) return this.#open(tx, scope, active)
    if (options?.create === false) throw new WfError('encryption.key_unavailable', 'The response data key is unavailable')
    await this.#lock(tx, scope)
    const created = await this.#activeKey(tx, scope)
    return created ? this.#open(tx, scope, created) : this.#create(tx, scope)
  }

  async initialize(tx: SqlExecutor, tenantId: string) {
    const scope = tenantIdSchema.parse(tenantId)
    await this.#lock(tx, scope)
    const active = await this.#activeKey(tx, scope)
    const { version, key } = active ? await this.#open(tx, scope, active) : await this.#create(tx, scope)
    key.fill(0)
    return { version, created: !active }
  }

  async checkCurrent(tx: SqlExecutor, tenantId: string): Promise<v.infer<typeof responseKeyCheckSchema>> {
    const scope = tenantIdSchema.parse(tenantId)
    const active = await this.#activeKey(tx, scope)
    if (!active) return { status: 'uninitialized' }
    try {
      const { version, key } = await this.#open(tx, scope, active)
      key.fill(0)
      return { status: 'ready', version }
    } catch (error) {
      if (error instanceof WfError && ['encryption.key_unavailable', 'encryption.invalid_key',
        'encryption.invalid_ciphertext', 'kms.unavailable'].includes(error.code)) return { status: 'unavailable' }
      throw error
    }
  }

  async forVersion(tx: SqlExecutor, tenantId: string, version: number) {
    const scope = tenantIdSchema.parse(tenantId)
    const [row] = await tx.query(`
      SELECT ${keyColumns} FROM core.encryption_keys WHERE tenant_id = $1 AND version = $2
    `, [scope, keyVersion.parse(version)])
    if (!row) throw new WfError('encryption.key_unavailable', 'The response data key is unavailable')
    return this.#open(tx, scope, row)
  }

  async rotate(tx: SqlExecutor, tenantId: string, expectedVersion?: number) {
    const scope = tenantIdSchema.parse(tenantId)
    await this.#lock(tx, scope)
    if (expectedVersion !== undefined) {
      const expected = keyVersion.parse(expectedVersion)
      const active = await this.#activeKey(tx, scope)
      if (active?.version !== expected) throw new WfError('conflict.response_key_version', 'The active response key version changed or is missing')
      const { key } = await this.#open(tx, scope, active)
      key.fill(0)
    }
    return this.#create(tx, scope, true)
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

  async #open(tx: SqlExecutor, tenantId: string, raw: unknown) {
    const stored = storedKey.safeParse(raw)
    if (!stored.success) throw new WfError('encryption.key_unavailable', 'The response data key is unavailable')
    const { version, ...wrapped } = stored.data
    const key = await this.keys.unwrap({ tenantId, version }, wrapped, tx)
    try { checkDataKey(key) } catch (error) {
      if (key instanceof Uint8Array) key.fill(0)
      throw error
    }
    return { version, key }
  }

  async #create(tx: SqlExecutor, tenantId: string, retireActive = false) {
    const [row] = await tx.query(`SELECT COALESCE(max(version), 0) AS latest FROM core.encryption_keys WHERE tenant_id = $1`, [tenantId])
    const latest = v.number().int().min(0).max(maxVersion).parse(row?.latest)
    if (latest === maxVersion) throw new WfError('encryption.version_exhausted', 'The response data key version limit was reached')
    const version = latest + 1
    const key = generateResponseDataKey()
    try {
      const { wrappedKey, kekRef } = wrappedResponseKey.parse(await this.keys.wrap({ tenantId, version }, key, tx))
      if (retireActive) await tx.query(`
        UPDATE core.encryption_keys SET retired_at = clock_timestamp()
        WHERE tenant_id = $1 AND retired_at IS NULL
      `, [tenantId])
      await tx.query(`
        INSERT INTO core.encryption_keys (tenant_id, version, wrapped_dek, kek_ref) VALUES ($1, $2, $3::bytea, $4)
      `, [tenantId, version, wrappedKey, kekRef])
      return { version, key }
    } catch (error) {
      key.fill(0)
      throw error
    }
  }
}
