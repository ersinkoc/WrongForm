import { v } from '@oxog/vld'
import type { DatabasePool } from '../db/pools.js'
import { scopedTransaction } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import { writeIdentityAudit } from './audit.js'
import { hashPassword, passwordCredentialsSchema } from './passwords.js'

const firstPlatformAdmin = passwordCredentialsSchema.extend({ name: v.string().trim().min(1).max(160) })
const initialAdminLock = 0x57464144

export async function createFirstPlatformAdmin(pool: DatabasePool, input: unknown): Promise<{ readonly id: string }> {
  const parsed = firstPlatformAdmin.safeParse(input)
  if (!parsed.success) throw new WfError('validation.platform_admin', 'Invalid platform administrator details')
  const { email, name, password } = parsed.data
  const hash = await hashPassword(password)
  return scopedTransaction(pool, async sql => {
    // A competing command must read the committed account after it obtains the lock.
    await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
    await sql.query('SET LOCAL ROLE wrongform_platform')
    await sql.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, $2::integer)', [initialAdminLock, 1])
    const [existing] = await sql.query('SELECT id FROM core.users WHERE is_platform_admin LIMIT 1')
    if (existing) throw new WfError('conflict.platform_admin_exists', 'A platform administrator already exists')
    const id = newId('usr')
    const [inserted] = await sql.query(`
      INSERT INTO core.users (id, email, name, password_hash, is_platform_admin)
      VALUES ($1, $2, $3, $4, true) ON CONFLICT (email) DO NOTHING RETURNING id
    `, [id, email, name, hash])
    if (!inserted) throw new WfError('conflict.platform_admin_email', 'This email already belongs to a user')
    await writeIdentityAudit(sql, { subject: { type: 'user', id }, action: 'auth.platform_admin.created', data: {} })
    return { id }
  })
}
