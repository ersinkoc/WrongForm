import { v } from '@oxog/vld'
import { activateInstallationKey, appendAudit, totpSeedAddress, WfError } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeys, SecretAddress, SqlExecutor } from '@wrongform/kernel'
import { receiptContactAddress } from '../services/notify/protected-receipt-contact.js'
import { checkoutDataAddress, clientAddress } from '../services/payments/intent-store.js'

const batchSize = 200
const bytes = v.custom<Uint8Array>(value => value instanceof Uint8Array)
const version = v.number().int().positive()

interface Rewrite { readonly rewritten: number; readonly unreadable: number }
interface Batch extends Rewrite { readonly next: readonly string[] | null }
type RewriteBatch = (sql: SqlExecutor, keys: InstallationKeys, after: readonly string[], limit: number) => Promise<Batch>

const unreadableCodes: ReadonlySet<string> = new Set([
  'secret.invalid_ciphertext', 'secret.key_unavailable', 'encryption.invalid_ciphertext', 'encryption.key_unavailable', 'encryption.invalid_key',
])

async function rewriteRows<Row>(input: readonly unknown[], schema: v.Schema<Row, unknown, unknown>, limit: number,
  cursor: (row: Row) => readonly string[], rewrite: (row: Row) => Promise<unknown>): Promise<Batch> {
  const rows = v.array(schema).parse(input)
  let rewritten = 0
  let unreadable = 0
  for (const row of rows) {
    try {
      await rewrite(row)
      rewritten++
    } catch (error) {
      if (!(error instanceof WfError) || !unreadableCodes.has(error.code)) throw error
      unreadable++
    }
  }
  const last = rows.at(-1)
  return { rewritten, unreadable, next: last && rows.length === limit ? cursor(last) : null }
}

function reseal({ secrets }: InstallationKeys, address: SecretAddress, ciphertext: Uint8Array, keyVersion: number) {
  return secrets.encrypt(address, secrets.decrypt(address, ciphertext, keyVersion))
}

const secretRow = v.object({
  id: v.string(), tenantId: v.string().nullable(), owner: v.string(), name: v.string(), ciphertext: bytes, keyVersion: version,
})
const rewriteSecrets: RewriteBatch = async (sql, keys, [after = ''], limit) => rewriteRows(await sql.query(`
  SELECT id, tenant_id AS "tenantId", owner, name, ciphertext, key_version AS "keyVersion" FROM core.secrets
  WHERE key_version < $1 AND id > $2 ORDER BY id LIMIT $3
`, [keys.version, after, limit]), secretRow, limit, ({ id }) => [id], async ({ id, tenantId, owner, name, ciphertext, keyVersion }) => {
  const next = reseal(keys, { tenantId, owner, name }, ciphertext, keyVersion)
  await sql.query('UPDATE core.secrets SET ciphertext = $2::bytea, key_version = $3 WHERE id = $1 AND key_version = $4',
    [id, next.ciphertext, next.keyVersion, keyVersion])
})

const responseKeyRow = v.object({ tenantId: v.string(), version, kekRef: v.string(), wrappedKey: bytes })
const rewriteResponseKeys: RewriteBatch = async (sql, keys, [tenant = '', after = '0'], limit) => rewriteRows(await sql.query(`
  SELECT tenant_id AS "tenantId", version, kek_ref AS "kekRef", wrapped_dek AS "wrappedKey" FROM core.encryption_keys
  WHERE kek_ref LIKE 'master:v%' AND kek_ref <> $1 AND (tenant_id, version) > ($2, $3::int)
  ORDER BY tenant_id, version LIMIT $4
`, [`master:v${keys.version}`, tenant, Number(after), limit]), responseKeyRow, limit, row => [row.tenantId, String(row.version)],
async ({ tenantId, version, ...wrapped }) => {
  const key = keys.responses.unwrap({ tenantId, version }, wrapped)
  try {
    const { kekRef, wrappedKey } = keys.responses.wrap({ tenantId, version }, key)
    await sql.query(`UPDATE core.encryption_keys SET wrapped_dek = $3::bytea, kek_ref = $4
      WHERE tenant_id = $1 AND version = $2 AND kek_ref = $5`, [tenantId, version, wrappedKey, kekRef, wrapped.kekRef])
  } finally { key.fill(0) }
})

const authenticatorRow = v.object({ id: v.string(), userId: v.string(), ciphertext: v.string(), keyVersion: version })
const rewriteAuthenticators: RewriteBatch = async (sql, keys, [after = ''], limit) => rewriteRows(await sql.query(`
  SELECT id, user_id AS "userId", data->'seed'->>'ciphertext' AS ciphertext, (data->'seed'->>'keyVersion')::int AS "keyVersion"
  FROM core.auth_identities
  WHERE provider = 'totp' AND (data->'seed'->>'keyVersion')::int < $1 AND id > $2 ORDER BY id LIMIT $3
`, [keys.version, after, limit]), authenticatorRow, limit, ({ id }) => [id], async ({ id, userId, ciphertext, keyVersion }) => {
  const next = reseal(keys, totpSeedAddress(userId), Buffer.from(ciphertext, 'base64url'), keyVersion)
  await sql.query(`UPDATE core.auth_identities SET data = jsonb_set(data, '{seed}', data->'seed' || $2::jsonb) WHERE id = $1`,
    [id, { ciphertext: Buffer.from(next.ciphertext).toString('base64url'), keyVersion: next.keyVersion }])
})

// The unpartitioned key table gives a stable cursor. The creation time selects the response partition.
const contactRow = v.object({ id: v.string(), tenantId: v.string(), createdAt: v.string(), ciphertext: bytes.nullable(), keyVersion: version.nullable() })
const rewriteReceiptContacts: RewriteBatch = async (sql, keys, [after = ''], limit) => {
  const page = v.array(contactRow).parse(await sql.query(`
    WITH page AS MATERIALIZED (
      SELECT id, tenant_id, created_at FROM core.submission_keys WHERE id > $1 ORDER BY id LIMIT $2
    )
    SELECT p.id, p.tenant_id AS "tenantId", p.created_at::text AS "createdAt", s.receipt_recipient AS ciphertext,
      s.receipt_recipient_key_version AS "keyVersion"
    FROM page p LEFT JOIN core.submissions s ON s.id = p.id AND s.tenant_id = p.tenant_id AND s.created_at = p.created_at
      AND s.receipt_recipient_key_version < $3
    ORDER BY p.id
  `, [after, limit, keys.version]))
  const sealed = page.flatMap(({ ciphertext, keyVersion, ...row }) => ciphertext && keyVersion ? [{ ...row, ciphertext, keyVersion }] : [])
  // Re-encryption leaves the response unchanged, so its revision stays the same for people editing it.
  if (sealed.length) await sql.query("SELECT set_config('app.response_key_rewrite', 'enabled', true)")
  const { rewritten, unreadable } = await rewriteRows(sealed, contactRow, limit, () => [], async ({ id, tenantId, createdAt, ciphertext, keyVersion }) => {
    if (!ciphertext || !keyVersion) return
    const next = reseal(keys, receiptContactAddress(tenantId, id), ciphertext, keyVersion)
    await sql.query(`UPDATE core.submissions SET receipt_recipient = $4::bytea, receipt_recipient_key_version = $5
      WHERE tenant_id = $1 AND id = $2 AND created_at = $3::timestamptz AND receipt_recipient_key_version = $6`,
    [tenantId, id, createdAt, next.ciphertext, next.keyVersion, keyVersion])
  })
  const last = page.at(-1)
  return { rewritten, unreadable, next: last && page.length === limit ? [last.id] : null }
}

const paymentRow = v.object({
  id: v.string(), tenantId: v.string(), client: bytes.nullable(), clientVersion: version.nullable(),
  checkout: bytes.nullable(), checkoutVersion: version.nullable(),
})
const rewritePayments: RewriteBatch = async (sql, keys, [after = ''], limit) => rewriteRows(await sql.query(`
  SELECT id, tenant_id AS "tenantId", client_ciphertext AS client, client_key_version AS "clientVersion",
    checkout_data_ciphertext AS checkout, checkout_data_key_version AS "checkoutVersion"
  FROM core.payment_intents
  WHERE (client_key_version < $1 OR checkout_data_key_version < $1) AND id > $2 ORDER BY id LIMIT $3
`, [keys.version, after, limit]), paymentRow, limit, ({ id }) => [id], async row => {
  const client = row.client && row.clientVersion ? reseal(keys, clientAddress(row, row.id), row.client, row.clientVersion) : null
  const checkout = row.checkout && row.checkoutVersion
    ? reseal(keys, checkoutDataAddress(row, row.id), row.checkout, row.checkoutVersion) : null
  await sql.query(`UPDATE core.payment_intents SET client_ciphertext = $2::bytea, client_key_version = $3,
    checkout_data_ciphertext = $4::bytea, checkout_data_key_version = $5 WHERE id = $1`,
  [row.id, client?.ciphertext ?? null, client?.keyVersion ?? null, checkout?.ciphertext ?? null, checkout?.keyVersion ?? null])
})

const categories = {
  secrets: rewriteSecrets, responseKeys: rewriteResponseKeys, authenticators: rewriteAuthenticators,
  receiptContacts: rewriteReceiptContacts, payments: rewritePayments,
} as const
type Report = { readonly [Name in keyof typeof categories]: Rewrite }

/** Encrypts the stored values of one database with the active key. Each batch commits separately, so a repeated run continues. */
export async function rewriteInstallationEnvelopes(database: Pick<DatabasePools, 'withPlatform'>, keys: InstallationKeys, limit = batchSize): Promise<Report> {
  async function rewrite(batch: RewriteBatch): Promise<Rewrite> {
    let after: readonly string[] | null = []
    let rewritten = 0
    let unreadable = 0
    while (after) {
      const cursor: readonly string[] = after
      const result = await database.withPlatform('tenancy', sql => batch(sql, keys, cursor, limit))
      rewritten += result.rewritten
      unreadable += result.unreadable
      after = result.next
    }
    return { rewritten, unreadable }
  }
  return {
    secrets: await rewrite(categories.secrets), responseKeys: await rewrite(categories.responseKeys),
    authenticators: await rewrite(categories.authenticators), receiptContacts: await rewrite(categories.receiptContacts),
    payments: await rewrite(categories.payments),
  }
}

/** Refuses to seal a configured key that cannot open the values this installation already stores. */
async function verifyConfiguredKey(sql: SqlExecutor, keys: InstallationKeys): Promise<void> {
  const refuse = () => { throw new WfError('secret.master_key_mismatch', 'The configured master key does not belong to this installation') }
  const [secret] = await sql.query(`SELECT id, tenant_id AS "tenantId", owner, name, ciphertext, key_version AS "keyVersion"
    FROM core.secrets WHERE NOT (tenant_id IS NULL AND owner = 'core') ORDER BY created_at DESC LIMIT 1`)
  const [responseKey] = await sql.query(`SELECT tenant_id AS "tenantId", version, kek_ref AS "kekRef", wrapped_dek AS "wrappedKey"
    FROM core.encryption_keys WHERE kek_ref LIKE 'master:v%' ORDER BY created_at DESC LIMIT 1`)
  const [authenticator] = await sql.query(`SELECT id, user_id AS "userId", data->'seed'->>'ciphertext' AS ciphertext,
    (data->'seed'->>'keyVersion')::int AS "keyVersion" FROM core.auth_identities WHERE provider = 'totp' ORDER BY id DESC LIMIT 1`)
  try {
    if (secret) {
      const { tenantId, owner, name, ciphertext, keyVersion } = secretRow.parse(secret)
      keys.secrets.decrypt({ tenantId, owner, name }, ciphertext, keyVersion)
    }
    if (responseKey) {
      const { tenantId, version, ...wrapped } = responseKeyRow.parse(responseKey)
      keys.responses.unwrap({ tenantId, version }, wrapped).fill(0)
    }
    if (authenticator) {
      const { userId, ciphertext, keyVersion } = authenticatorRow.parse(authenticator)
      keys.secrets.decrypt(totpSeedAddress(userId), Buffer.from(ciphertext, 'base64url'), keyVersion)
    }
  } catch (error) {
    if (error instanceof WfError && unreadableCodes.has(error.code)) refuse()
    throw error
  }
}

export async function replaceMasterKey(primary: DatabasePools, configured: Uint8Array, replacement: Uint8Array,
  dedicated: ReadonlyMap<string, (run: (database: DatabasePools) => Promise<Report | null>) => Promise<Report | null>> = new Map()) {
  const { keys, activated } = await activateInstallationKey(primary, configured, replacement, async (sql, current) => {
    await verifyConfiguredKey(sql, current)
    // Browser sessions hold a CSRF value signed with the replaced key, so people sign in again.
    const [ended] = await sql.query(`WITH ended AS (
      UPDATE core.sessions SET revoked_at = statement_timestamp() WHERE revoked_at IS NULL RETURNING 1
    ) SELECT count(*)::int AS sessions FROM ended`)
    await appendAudit(sql, {
      tenantId: null, actor: { type: 'system', id: null }, action: 'installation.master_key_replaced',
      subject: { type: 'installation', id: null }, data: { keyVersion: current.version + 1, revokedSessions: Number(ended?.sessions) },
    })
  })
  const shared = await rewriteInstallationEnvelopes(primary, keys)
  const targets: Record<string, Report> = {}
  for (const [reference, use] of dedicated) {
    const report = await use(async database => {
      const [prepared] = await database.withPlatform('tenancy', sql => sql.query("SELECT to_regclass('core.secrets') IS NOT NULL AS ready"))
      return prepared?.ready === true ? rewriteInstallationEnvelopes(database, keys) : null
    })
    if (report) targets[reference] = report
  }
  const complete = [shared, ...Object.values(targets)].every(report => Object.values(report).every(({ unreadable }) => unreadable === 0))
  return { keyVersion: keys.version, activated, complete, shared, targets }
}
