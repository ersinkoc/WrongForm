import { v } from '@oxog/vld'
import { installationPublicUrlSchema } from '../config/installation-public-url.js'
import type { DatabasePool, DatabasePools, SqlExecutor } from '../db/pools.js'
import { scopedTransaction } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import type { SecretStore } from '../security/secrets.js'
import { writeIdentityAudit } from './audit.js'
import { assertPasswordContext, hashPassword, newLocalPasswordSchema, passwordCredentialsSchema } from './passwords.js'

const platformAdminFields = {
  email: passwordCredentialsSchema.shape.email, password: newLocalPasswordSchema, name: v.string().trim().min(1).max(160),
}
export const firstPlatformAdminSchema = v.strictObject(platformAdminFields)
export const firstPlatformAdminSetupSchema = v.strictObject({ ...platformAdminFields, publicUrl: installationPublicUrlSchema.exactOptional() })
const initialAdminLock = 0x57464144

export async function hasPlatformAdmin(sql: SqlExecutor): Promise<boolean> {
  const [existing] = await sql.query('SELECT id FROM core.users WHERE is_platform_admin LIMIT 1')
  return existing !== undefined
}

type CreatedAdmin = { readonly id: string }
type RunProvisioning = (run: (sql: SqlExecutor) => Promise<CreatedAdmin>) => Promise<CreatedAdmin>
type SetupAccount = v.infer<typeof firstPlatformAdminSetupSchema>
interface InstallationSecret {
  readonly owner: string
  readonly name: string
  readonly value: string
  readonly store: Pick<SecretStore, 'putWithin'>
}

async function provision(input: unknown, schema: v.Schema<SetupAccount, unknown, unknown>,
  transaction: RunProvisioning, assumePlatformRole: boolean, secret?: InstallationSecret): Promise<CreatedAdmin> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new WfError('validation.platform_admin', 'Invalid platform administrator details')
  const { email, name, password, publicUrl } = parsed.data
  assertPasswordContext(password, email)
  const hash = await hashPassword(password)
  return transaction(async sql => {
    // A competing request must read the committed account after it obtains the lock.
    await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
    if (assumePlatformRole) await sql.query('SET LOCAL ROLE wrongform_platform')
    await sql.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, $2::integer)', [initialAdminLock, 1])
    if (await hasPlatformAdmin(sql)) throw new WfError('conflict.platform_admin_exists', 'A platform administrator already exists')
    const id = newId('usr')
    const [inserted] = await sql.query(`
      INSERT INTO core.users (id, email, name, password_hash, is_platform_admin)
      VALUES ($1, $2, $3, $4, true) ON CONFLICT (email) DO NOTHING RETURNING id
    `, [id, email, name, hash])
    if (!inserted) throw new WfError('conflict.platform_admin_email', 'This email already belongs to a user')
    if (publicUrl !== undefined) {
      await sql.query(
        'INSERT INTO core.installation_settings (public_url) VALUES ($1) ON CONFLICT (singleton) DO UPDATE SET public_url = EXCLUDED.public_url',
        [new URL(publicUrl).origin],
      )
    }
    if (secret) await secret.store.putWithin(sql, { tenantId: null, owner: secret.owner, name: secret.name }, secret.value)
    await writeIdentityAudit(sql, { subject: { type: 'user', id }, action: 'auth.platform_admin.created', data: {} })
    return { id }
  })
}

export function createFirstPlatformAdmin(pool: DatabasePool, input: unknown): Promise<CreatedAdmin> {
  return provision(input, firstPlatformAdminSchema, run => scopedTransaction(pool, run), true)
}

export function createFirstPlatformAdminInDatabase(database: Pick<DatabasePools, 'withPlatform'>,
  input: unknown, secret?: InstallationSecret): Promise<CreatedAdmin> {
  return provision(input, firstPlatformAdminSetupSchema, run => database.withPlatform('identity', run), false, secret)
}
