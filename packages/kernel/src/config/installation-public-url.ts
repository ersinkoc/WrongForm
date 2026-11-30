import { v } from '@oxog/vld'
import type { SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'

export const installationPublicUrlSchema = v.string().trim().max(2_048).refine(
  value => /^https?:\/\/[^/@?#\\\s]+\/?$/iu.test(value) && URL.canParse(value),
  'Expected an HTTP or HTTPS origin.',
)

export async function resolveInstallationPublicUrl(sql: Pick<SqlExecutor, 'query'>, fallback: URL): Promise<URL> {
  const [row] = await sql.query('SELECT public_url FROM core.installation_settings')
  if (!row) return fallback
  const parsed = installationPublicUrlSchema.safeParse(row.public_url)
  if (!parsed.success) throw new WfError('db.installation_public_url_invalid', 'The stored installation URL is invalid')
  return new URL(parsed.data)
}
