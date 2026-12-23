import { execFile } from 'node:child_process'
import { statfs, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'

const GiB = 1024 ** 3
const minimumReserveGiB = 8
const reserveGiBSchema = v.number().int().min(minimumReserveGiB).max(Math.floor(Number.MAX_SAFE_INTEGER / GiB))
const forecastSamples = 500_000
const progressInterval = 1_000_000
const databaseInfo = v.object({ databaseBytes: v.number(), postgres: v.string() })
const containerId = v.string().regex(/^[0-9a-f]{64}$/u).optional()
const execute = promisify(execFile)
export const capacitySizes = {
  smoke: { organizations: 4, versionsPerOrganization: 3, responses: 40_000, measuredFormResponses: 10_000 },
  regression: { organizations: 1000, versionsPerOrganization: 100, responses: 10_000_000, measuredFormResponses: 1_000_000 },
  full: { organizations: 1000, versionsPerOrganization: 100, responses: 50_000_000, measuredFormResponses: 1_000_000 },
} as const

interface SeedScope {
  readonly tenantId: string
  readonly formId: string
}

async function availableDatabaseBytes(storage: string | undefined, container: string | undefined) {
  if (!container) {
    const { bavail, bsize } = await statfs(storage ?? process.cwd())
    return bavail * bsize
  }

  const failure = 'Capacity fixture could not measure PostgreSQL storage'
  const { stdout } = await execute('docker', ['exec', container, 'df', '-Pk', '/var/lib/postgresql'], {
    timeout: 10_000, maxBuffer: 8_192,
  }).catch(() => { throw new Error(failure) })
  const lines = stdout.trim().split('\n')
  const columns = lines.length === 2 ? /\s+\d+\s+\d+\s+(\d+)\s+\d+%\s+\S+$/u.exec(lines[1] ?? '') : null
  const bytes = Number(columns?.[1]) * 1024
  if (!Number.isSafeInteger(bytes)) throw new Error(failure)
  return bytes
}

export async function seedInstallCapacity(pool: SqlExecutor, { tenantId, formId }: SeedScope, mode: keyof typeof capacitySizes, report: string) {
  const size = capacitySizes[mode]
  const storage = process.env.WRONGFORM_CAPACITY_STORAGE_PATH
  const container = storage === undefined ? containerId.parse(process.env.WRONGFORM_CAPACITY_DATABASE_CONTAINER) : undefined
  const reserveGiB = reserveGiBSchema.parse(Number(process.env.WRONGFORM_CAPACITY_RESERVE_GIB ?? minimumReserveGiB))
  const reserveBytes = reserveGiB * GiB
  let seeded = 0
  const available = () => availableDatabaseBytes(storage, container)
  async function checkSpace() {
    const availableBytes = await available()
    if (availableBytes >= reserveBytes) return
    const shortage = { mode, status: 'insufficient-disk', sampleResponses: seeded, targetResponses: size.responses,
      availableBytes, reserveBytes }
    await writeFile(report, JSON.stringify(shortage, null, 2) + '\n')
    throw new Error(`Capacity fixture storage has less than ${reserveGiB} GiB available`)
  }
  async function readDatabaseInfo() {
    const [row] = await pool.query(`SELECT pg_database_size(current_database())::double precision AS "databaseBytes",
      current_setting('server_version') AS postgres`)
    return databaseInfo.parse(row)
  }
  await checkSpace()

  // Copy the same valid publication into independent organizations and versions.
  await pool.query(`
    INSERT INTO core.tenants (id,slug,name,plan_id,status)
    SELECT 'tnt_' || lpad(n::text,26,'0'), 'capacity-' || n, 'Capacity ' || n, 'realtime-test', 'active'
    FROM generate_series(2,$1::integer) n
  `, [size.organizations])
  await pool.query(`
    INSERT INTO core.workspaces (id,tenant_id,name)
    SELECT 'ws_' || lpad(n::text,26,'0'), 'tnt_' || lpad(n::text,26,'0'), 'Capacity'
    FROM generate_series(2,$1::integer) n
  `, [size.organizations])
  await pool.query(`
    INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
    SELECT 'frm_' || lpad(n::text,26,'0'), 'tnt_' || lpad(n::text,26,'0'), 'ws_' || lpad(n::text,26,'0'),
      'capacity', 'Capacity', 'published', draft_schema, created_by
    FROM core.forms CROSS JOIN generate_series(2,$3::integer) n
    WHERE tenant_id = $1 AND id = $2
  `, [tenantId, formId, size.organizations])
  await pool.query(`
    WITH fixture AS (
      SELECT schema, schema_hash, plugin_lock FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND version = 1
    )
    INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    SELECT 'fv_' || lpad((n * $4::integer + revision)::text,26,'0'),
      CASE WHEN n = 1 THEN $1 ELSE 'tnt_' || lpad(n::text,26,'0') END,
      CASE WHEN n = 1 THEN $2 ELSE 'frm_' || lpad(n::text,26,'0') END,
      revision, schema, schema_hash, plugin_lock, 0, 'capacity'
    FROM fixture CROSS JOIN generate_series(1,$3::integer) n CROSS JOIN generate_series(1,$4::integer) revision
    WHERE n <> 1 OR revision <> 1
  `, [tenantId, formId, size.organizations, size.versionsPerOrganization])
  await pool.query(`
    UPDATE core.forms form SET current_version_id = publication.id
    FROM core.form_versions publication
    WHERE publication.tenant_id = form.tenant_id AND publication.form_id = form.id AND publication.version = $1
  `, [size.versionsPerOrganization])

  const background = size.responses - size.measuredFormResponses
  const responsesPerBackgroundTenant = Math.floor(background / (size.organizations - 1))
  const extra = background % (size.organizations - 1)
  const baseline = await readDatabaseInfo()
  let nextProgress = progressInterval
  const startedAt = performance.now()
  for (let organization = 1; organization <= size.organizations; organization++) {
    const measured = organization === 1
    const id = String(organization).padStart(26, '0')
    const count = measured ? size.measuredFormResponses : responsesPerBackgroundTenant + Number(organization - 1 <= extra)
    for (let first = 1; first <= count; first += 50_000) {
      await checkSpace()
      const last = Math.min(first + 49_999, count)
      await pool.query(`
        INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,created_at)
        SELECT 'sub_' || lpad(($3::integer + number)::text,26,'0'), $1, $2, publication.id, number,
          CASE WHEN number % 97 = 0 THEN 'reviewing' ELSE 'new' END,
          jsonb_build_object('rank', number % 23), '{}', TIMESTAMPTZ '2026-03-16T12:15:00Z' + number * INTERVAL '1 second'
        FROM generate_series($4::integer,$5::integer) number
        JOIN core.form_versions publication ON publication.tenant_id = $1 AND publication.form_id = $2
          AND publication.version = ((number - 1) % $6::integer) + 1
      `, [measured ? tenantId : 'tnt_' + id, measured ? formId : 'frm_' + id, seeded - first + 1, first, last, size.versionsPerOrganization])
      seeded += last - first + 1
      const reachedProgress = seeded >= nextProgress
      if (mode !== 'smoke' && (seeded === forecastSamples || (reachedProgress && !measured))) {
        const info = await readDatabaseInfo()
        const availableBytes = await available()
        const remainingBytes = Math.ceil((info.databaseBytes - baseline.databaseBytes) / seeded * (size.responses - seeded))
        const fits = remainingBytes + reserveBytes <= availableBytes
        const forecast = { mode, status: fits ? 'seeding' : 'insufficient-disk', sampleResponses: seeded, targetResponses: size.responses,
          estimatedRemainingBytes: remainingBytes, availableBytes, reserveBytes, ...info }
        await writeFile(report, JSON.stringify(forecast, null, 2) + '\n')
        if (!fits) {
          throw new Error('Capacity fixture disk forecast exceeds available space. See the capacity report.')
        }
      }
      if (reachedProgress) {
        process.stdout.write(`Seeded ${seeded} of ${size.responses} capacity responses in ${Math.round((performance.now() - startedAt) / 1000)} s\n`)
        nextProgress += progressInterval
      }
    }
  }

  await pool.query('ANALYZE core.submissions')
  await pool.query('ANALYZE core.form_versions')
  const rows = await pool.query(`SELECT
    (SELECT count(*)::integer FROM core.tenants) AS organizations,
    (SELECT count(*)::integer FROM core.form_versions) AS versions,
    (SELECT count(*)::integer FROM core.submissions) AS responses,
    (SELECT count(*)::integer FROM core.submissions WHERE tenant_id = $1 AND form_id = $2) AS "measuredFormResponses",
    pg_database_size(current_database())::double precision AS "databaseBytes",
    current_setting('server_version') AS postgres`, [tenantId, formId])
  return v.object({ organizations: v.number(), versions: v.number(), responses: v.number(), measuredFormResponses: v.number(),
    databaseBytes: v.number(), postgres: v.string() }).parse(rows[0])
}
