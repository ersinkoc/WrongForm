import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import { aesGcmKeySize } from './authenticated-bytes.js'
import { ResponseKeyRing } from './envelope.js'
import { SecretKeyRing } from './secrets.js'
import type { MasterKey } from './secrets.js'

/** The active master key together with every key it replaced. */
export interface InstallationKeys {
  readonly version: number
  /** Protects new envelopes and short-lived signatures. */
  readonly current: Uint8Array
  /** Derives stored digests and mailed links, so it stays the same when the master key is replaced. */
  readonly lookup: Uint8Array
  readonly secrets: SecretKeyRing
  readonly responses: ResponseKeyRing
}

export type InstallationKeySource = Uint8Array | InstallationKeys

const owner = 'core'
const namePrefix = 'installation-key:v'
const formerKey = v.object({
  name: v.string().regex(/^installation-key:v[1-9][0-9]{0,9}$/u),
  ciphertext: v.custom<Uint8Array>(value => value instanceof Uint8Array),
  key_version: v.number().int().min(2),
})

function build(masters: readonly MasterKey[]): InstallationKeys {
  const active = masters.at(-1)
  const first = masters[0]
  if (!active || !first) throw new WfError('secret.invalid_key_ring', 'The active master key version is missing')
  return {
    version: active.version, current: active.key, lookup: first.key,
    secrets: new SecretKeyRing(active.version, masters), responses: new ResponseKeyRing(active.version, masters),
  }
}

export function installationKeys(source: InstallationKeySource): InstallationKeys {
  return source instanceof Uint8Array ? build([{ version: 1, key: source }]) : source
}

export function currentKey(source: InstallationKeySource): Uint8Array {
  return source instanceof Uint8Array ? source : source.current
}

export function lookupKey(source: InstallationKeySource): Uint8Array {
  return source instanceof Uint8Array ? source : source.lookup
}

function address(version: number) {
  return { tenantId: null, owner, name: namePrefix + version }
}

function mismatch(): WfError {
  return new WfError('secret.master_key_mismatch', 'The configured master key does not belong to this installation')
}

async function readMasters(sql: SqlExecutor, key: Uint8Array): Promise<readonly MasterKey[]> {
  // A new installation reads its keys before the first migration creates the table.
  const [storage] = await sql.query("SELECT to_regclass('core.secrets') IS NOT NULL AS ready")
  if (storage?.ready !== true) return [{ version: 1, key }]
  const rows = v.array(formerKey).safeParse(await sql.query(`
    SELECT name, ciphertext, key_version FROM core.secrets
    WHERE tenant_id IS NULL AND owner = $1 AND starts_with(name, $2)
  `, [owner, namePrefix]))
  if (!rows.success) throw new WfError('secret.invalid_ciphertext', 'The stored installation keys are invalid')
  const active = rows.data.length + 1
  const opener = new SecretKeyRing(active, [{ version: active, key }])
  const former = rows.data.map(({ name, ciphertext, key_version }) => {
    const version = Number(name.slice(namePrefix.length))
    if (key_version !== active || version >= active) {
      throw new WfError('secret.invalid_ciphertext', 'The stored installation keys are invalid')
    }
    try { return { version, key: Buffer.from(opener.decrypt(address(version), ciphertext, key_version), 'base64') } }
    catch { throw mismatch() }
  })
  return [...former.sort((left, right) => left.version - right.version), { version: active, key }]
}

/** Opens the keys that the configured master key replaced. It fails when that key is not the active one. */
export function loadInstallationKeys(database: Pick<DatabasePools, 'withPlatform'>, key: Uint8Array): Promise<InstallationKeys> {
  return database.withPlatform('plugins', async sql => build(await readMasters(sql, key)))
}

/**
 * Makes the replacement the active key and seals the previous keys with it in one transaction.
 * Repeating the call with the same replacement returns the keys without another change.
 */
export function activateInstallationKey(database: Pick<DatabasePools, 'withPlatform'>, configured: Uint8Array, replacement: Uint8Array,
  verify: (sql: SqlExecutor, keys: InstallationKeys) => Promise<void>): Promise<{ readonly keys: InstallationKeys; readonly activated: boolean }> {
  if (configured.byteLength !== aesGcmKeySize || replacement.byteLength !== aesGcmKeySize) {
    throw new WfError('secret.invalid_key_ring', 'Master keys must have distinct versions and contain 32 bytes')
  }
  return database.withPlatform('plugins', async sql => {
    await sql.query("SELECT pg_advisory_xact_lock(hashtextextended('wrongform.installation-key', 0))")
    const replaced = await readMasters(sql, replacement).catch((error: unknown) => {
      if (error instanceof WfError && error.code === 'secret.master_key_mismatch') return
      throw error
    })
    if (replaced && replaced.length > 1) return { keys: build(replaced), activated: false }

    const masters = await readMasters(sql, configured)
    if (masters.some(({ key }) => Buffer.from(key).equals(replacement))) {
      throw new WfError('validation.master_key_reused', 'The new master key was already used by this installation')
    }
    await verify(sql, build(masters))
    const keys = build([...masters, { version: masters.length + 1, key: replacement }])
    for (const { version, key } of masters) {
      const { ciphertext, keyVersion } = keys.secrets.encrypt(address(version), Buffer.from(key).toString('base64'))
      await sql.query(`
        INSERT INTO core.secrets (id, tenant_id, owner, name, ciphertext, key_version) VALUES ($1, NULL, $2, $3, $4::bytea, $5)
        ON CONFLICT (tenant_id, owner, name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, key_version = EXCLUDED.key_version
      `, [newId('scr'), owner, namePrefix + version, ciphertext, keyVersion])
    }
    return { keys, activated: true }
  })
}
