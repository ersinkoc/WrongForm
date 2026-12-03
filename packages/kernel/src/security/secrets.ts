import { createCipheriv, createDecipheriv, createSecretKey, hkdfSync, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { v } from '@oxog/vld'
import { pluginIdSchema } from '@wrongform/schema'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'

const FORMAT = 1
const NONCE_SIZE = 12
const TAG_SIZE = 16
const HEADER_SIZE = 1 + NONCE_SIZE + TAG_SIZE
const KEY_SIZE = 32
const algorithm = 'aes-256-gcm'
const versionSchema = v.number().int().min(1).max(2_147_483_647)
const addressSchema = v.strictObject({
  tenantId: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
  owner: pluginIdSchema,
  name: v.string().refine(name => name.trim().length > 0 && !name.includes('\0'), 'Expected a valid secret name.'),
})
const ciphertextSchema = v.custom<Uint8Array>(value => value instanceof Uint8Array)
const storedSecret = v.strictObject({ ciphertext: ciphertextSchema, key_version: versionSchema })

export type SecretAddress = v.infer<typeof addressSchema>

export interface MasterKey {
  readonly version: number
  readonly key: Uint8Array
}

function authenticationData(address: SecretAddress, version: number): Buffer {
  return Buffer.from(JSON.stringify([FORMAT, version, address.tenantId, address.owner, address.name]))
}

export class SecretKeyRing {
  readonly #keys = new Map<number, KeyObject>()
  readonly #active: KeyObject

  constructor(private readonly activeVersion: number, input: readonly MasterKey[]) {
    for (const { version, key } of input) {
      if (!versionSchema.safeParse(version).success || !(key instanceof Uint8Array) ||
          key.byteLength !== KEY_SIZE || this.#keys.has(version)) {
        throw new WfError('secret.invalid_key_ring', 'Master keys must have distinct versions and contain 32 bytes')
      }
      const derived = hkdfSync('sha256', key, 'wrongform', `wrongform.secrets.v${version}`, KEY_SIZE)
      this.#keys.set(version, createSecretKey(Buffer.from(derived)))
    }
    const active = this.#keys.get(activeVersion)
    if (!active) throw new WfError('secret.invalid_key_ring', 'The active master key version is missing')
    this.#active = active
  }

  encrypt(address: SecretAddress, value: string): { readonly ciphertext: Uint8Array; readonly keyVersion: number } {
    const nonce = randomBytes(NONCE_SIZE)
    const cipher = createCipheriv(algorithm, this.#active, nonce, { authTagLength: TAG_SIZE })
    cipher.setAAD(authenticationData(address, this.activeVersion))
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return {
      keyVersion: this.activeVersion,
      ciphertext: Buffer.concat([Buffer.of(FORMAT), nonce, cipher.getAuthTag(), encrypted]),
    }
  }

  decrypt(address: SecretAddress, ciphertext: Uint8Array, version: number): string {
    const key = this.#keys.get(version)
    if (!key) throw new WfError('secret.key_unavailable', 'The master key version is unavailable')
    if (ciphertext.length < HEADER_SIZE || ciphertext[0] !== FORMAT) {
      throw new WfError('secret.invalid_ciphertext', 'The secret ciphertext has an invalid format')
    }
    const nonce = ciphertext.subarray(1, 1 + NONCE_SIZE)
    const tag = ciphertext.subarray(1 + NONCE_SIZE, HEADER_SIZE)
    try {
      const decipher = createDecipheriv(algorithm, key, nonce, { authTagLength: TAG_SIZE })
      decipher.setAAD(authenticationData(address, version))
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(ciphertext.subarray(HEADER_SIZE)), decipher.final()]).toString('utf8')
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
    const [row] = await tx.query(`
      SELECT ciphertext, key_version FROM core.secrets
      WHERE tenant_id IS NOT DISTINCT FROM $1 AND owner = $2 AND name = $3
    `, [scope.tenantId, scope.owner, scope.name])
    if (!row) return null
    const stored = storedSecret.safeParse(row)
    if (!stored.success) throw new WfError('secret.invalid_ciphertext', 'Invalid secret row')
    return this.keys.decrypt(scope, stored.data.ciphertext, stored.data.key_version)
  }

  async put(address: SecretAddress, value: string): Promise<void> {
    const scope = addressSchema.parse(address)
    await this.#transaction(scope.tenantId, tx => this.#put(tx, scope, value))
  }

  putWithin(tx: SqlExecutor, address: SecretAddress, value: string): Promise<void> {
    return this.#put(tx, addressSchema.parse(address), value)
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
