import { createSecretKey, hkdfSync } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { v } from '@oxog/vld'
import { pluginIdSchema } from '@wrongform/schema'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'

import { aesGcmFormat, aesGcmKeySize, decryptAesGcm, encryptAesGcm, isAesGcmCiphertext } from './authenticated-bytes.js'

const versionSchema = v.number().int().min(1).max(2_147_483_647)
const addressSchema = v.strictObject({
  tenantId: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
  owner: pluginIdSchema,
  name: v.string().refine(name => name.trim().length > 0 && !name.includes('\0'), 'Expected a valid secret name.'),
})
const ciphertextSchema = v.custom<Uint8Array>(value => value instanceof Uint8Array)
const storedSecret = v.strictObject({ ciphertext: ciphertextSchema, key_version: versionSchema })
type StoredSecret = v.infer<typeof storedSecret>

export type SecretAddress = v.infer<typeof addressSchema>

export interface MasterKey {
  readonly version: number
  readonly key: Uint8Array
}

function authenticationData(address: SecretAddress, version: number): Buffer {
  return Buffer.from(JSON.stringify([aesGcmFormat, version, address.tenantId, address.owner, address.name]))
}

export class SecretKeyRing {
  readonly #keys = new Map<number, KeyObject>()
  readonly #active: KeyObject

  constructor(private readonly activeVersion: number, input: readonly MasterKey[]) {
    for (const { version, key } of input) {
      if (!versionSchema.safeParse(version).success || !(key instanceof Uint8Array) ||
          key.byteLength !== aesGcmKeySize || this.#keys.has(version)) {
        throw new WfError('secret.invalid_key_ring', 'Master keys must have distinct versions and contain 32 bytes')
      }
      const derived = hkdfSync('sha256', key, 'wrongform', `wrongform.secrets.v${version}`, aesGcmKeySize)
      this.#keys.set(version, createSecretKey(Buffer.from(derived)))
    }
    const active = this.#keys.get(activeVersion)
    if (!active) throw new WfError('secret.invalid_key_ring', 'The active master key version is missing')
    this.#active = active
  }

  encrypt(address: SecretAddress, value: string): { readonly ciphertext: Uint8Array; readonly keyVersion: number } {
    return {
      keyVersion: this.activeVersion,
      ciphertext: encryptAesGcm(this.#active, authenticationData(address, this.activeVersion), Buffer.from(value, 'utf8')),
    }
  }

  decrypt(address: SecretAddress, ciphertext: Uint8Array, version: number): string {
    const key = this.#keys.get(version)
    if (!key) throw new WfError('secret.key_unavailable', 'The master key version is unavailable')
    if (!isAesGcmCiphertext(ciphertext)) {
      throw new WfError('secret.invalid_ciphertext', 'The secret ciphertext has an invalid format')
    }
    try {
      return decryptAesGcm(key, authenticationData(address, version), ciphertext).toString('utf8')
    } catch {
      throw new WfError('secret.invalid_ciphertext', 'The secret ciphertext cannot be authenticated')
    }
  }
}

export class SecretStore {
  constructor(private readonly db: DatabasePools, private readonly keys: SecretKeyRing) {}

  async get(address: SecretAddress): Promise<string | null> {
    const scope = addressSchema.parse(address)
    return this.#transaction(scope.tenantId, tx => this.#get(tx, scope))
  }

  getWithin(tx: SqlExecutor, address: SecretAddress): Promise<string | null> {
    return this.#get(tx, addressSchema.parse(address))
  }

  async #get(tx: SqlExecutor, scope: SecretAddress): Promise<string | null> {
    const stored = await this.#read(tx, scope)
    return stored === null ? null : this.keys.decrypt(scope, stored.ciphertext, stored.key_version)
  }

  revisionWithin(tx: SqlExecutor, address: SecretAddress): Promise<StoredSecret | null> {
    return this.#read(tx, addressSchema.parse(address))
  }

  async #read(tx: SqlExecutor, scope: SecretAddress): Promise<StoredSecret | null> {
    const [row] = await tx.query(`
      SELECT ciphertext, key_version FROM core.secrets
      WHERE tenant_id IS NOT DISTINCT FROM $1 AND owner = $2 AND name = $3
    `, [scope.tenantId, scope.owner, scope.name])
    if (!row) return null
    const stored = storedSecret.safeParse(row)
    if (!stored.success) throw new WfError('secret.invalid_ciphertext', 'Invalid secret row')
    return stored.data
  }

  async put(address: SecretAddress, value: string): Promise<void> {
    const scope = addressSchema.parse(address)
    await this.#transaction(scope.tenantId, tx => this.#put(tx, scope, value))
  }

  putWithin(tx: SqlExecutor, address: SecretAddress, value: string): Promise<void> {
    return this.#put(tx, addressSchema.parse(address), value)
  }

  async putIfCurrentWithin(tx: SqlExecutor, address: SecretAddress, value: string, revision: StoredSecret | null): Promise<boolean> {
    const scope = addressSchema.parse(address)
    const { ciphertext, keyVersion } = this.keys.encrypt(scope, value)
    const parameters = [scope.tenantId, scope.owner, scope.name, ciphertext, keyVersion]
    const written = revision === null
      ? await tx.query(`
        INSERT INTO core.secrets (tenant_id, owner, name, ciphertext, key_version, id)
        VALUES ($1, $2, $3, $4::bytea, $5, $6)
        ON CONFLICT (tenant_id, owner, name) DO NOTHING RETURNING id
      `, [...parameters, newId('scr')])
      : await tx.query(`
        UPDATE core.secrets SET ciphertext = $4::bytea, key_version = $5
        WHERE tenant_id IS NOT DISTINCT FROM $1 AND owner = $2 AND name = $3
          AND ciphertext = $6::bytea AND key_version = $7
        RETURNING id
      `, [...parameters, revision.ciphertext, revision.key_version])
    return written.length === 1
  }

  async #put(tx: SqlExecutor, scope: SecretAddress, value: string): Promise<void> {
    const { ciphertext, keyVersion } = this.keys.encrypt(scope, value)
    await tx.query(`
      INSERT INTO core.secrets (id, tenant_id, owner, name, ciphertext, key_version)
      VALUES ($1, $2, $3, $4, $5::bytea, $6)
      ON CONFLICT (tenant_id, owner, name) DO UPDATE
      SET ciphertext = EXCLUDED.ciphertext, key_version = EXCLUDED.key_version
    `, [newId('scr'), scope.tenantId, scope.owner, scope.name, ciphertext, keyVersion])
  }

  #transaction<Value>(tenantId: string | null, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value> {
    return tenantId === null ? this.db.withPlatform('plugins', run) : this.db.withTenant(tenantId, run)
  }
}
