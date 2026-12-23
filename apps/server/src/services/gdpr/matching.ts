import { v } from '@oxog/vld'
import { nodesInScope, privacyRequestIdSchema, privacyRequestKindSchema, privacySubjectEmailSchema } from '@wrongform/builder-core'
import type { FormSchema, NodeId } from '@wrongform/builder-core'
import { checkStructural, migrateSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, SecretStore, SqlExecutor } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { createPrivacySubjectHash, privacyRequestAddress } from './request-address.js'

const versionIdSchema = v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const publication = v.strictObject({ formId: formIdSchema, versionId: versionIdSchema, schema: v.unknown() })
const matched = v.strictObject({ id: submissionIdSchema, formId: formIdSchema, versionId: versionIdSchema,
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})
export type PrivacySubmissionMatch = v.infer<typeof matched>
const revisionedMatch = matched.extend({ revision: submissionRevisionSchema })
const batchSizeSchema = v.number().int().min(1).max(500)
const requestSubject = v.strictObject({ kind: privacyRequestKindSchema, hash: v.string() })
export interface PrivacyMatchingOptions {
  readonly batchSize?: number
  readonly signal?: AbortSignal
}
interface PrivacySnapshot {
  readonly tx: SqlExecutor
  readonly authority: SqlExecutor
  readonly kind: v.infer<typeof privacyRequestKindSchema>
  readonly pages: () => AsyncIterable<readonly PrivacySubmissionMatch[]>
}
const publicationBatchSize = 8

function* emailPaths(schema: FormSchema, roots: readonly NodeId[], scope: string): Iterable<string> {
  for (const node of nodesInScope(schema.nodes, roots)) {
    if (node.kind === 'repeat') {
      yield* emailPaths(schema, node.children, scope + '.' + JSON.stringify(node.key) + '[*]')
    } else if (node.kind === 'field' && node.type === 'core-fields/email') {
      yield 'strict ' + scope + '.' + JSON.stringify(node.key)
    }
  }
}

export function createPrivacySubmissionReader(database: Pick<DatabasePools, 'withTenant'>, secrets: Pick<SecretStore, 'getWithin'>,
  masterKey: InstallationKeySource, primary?: Pick<DatabasePools, 'withTenant'>) {
  const subjectHash = createPrivacySubjectHash(masterKey)
  return async <Result>(tenantId: string, id: string, read: (snapshot: PrivacySnapshot) => Promise<Result>, options: PrivacyMatchingOptions = {}) => {
    const requestId = privacyRequestIdSchema.parse(id)
    const limit = batchSizeSchema.parse(options.batchSize ?? 200)
    const { signal } = options
    const snapshot = (authority?: SqlExecutor) => database.withTenant(tenantId, async tx => {
      signal?.throwIfAborted()
      const authentication = authority ?? tx
      const { kind, email, hash } = await readPrivacySubject(tx, secrets, subjectHash, tenantId, requestId,
        ['recorded', 'processing'], authentication)
      return read({ tx, authority: authentication, kind, pages: () => matchingPages(tx, tenantId, email, hash, limit, signal) })
    }, { snapshot: true })
    return primary ? primary.withTenant(tenantId, snapshot) : snapshot()
  }
}

export async function readPrivacySubject(tx: SqlExecutor, secrets: Pick<SecretStore, 'getWithin'>, subjectHash: ReturnType<typeof createPrivacySubjectHash>,
  tenantId: string, requestId: string, statuses: readonly string[], authority = tx) {
  const [stored] = await tx.query(`SELECT r.kind, r.subject_email_hash AS hash FROM core.gdpr_requests r
    JOIN core.tenants t ON t.id = r.tenant_id AND t.status = 'active'
    WHERE r.tenant_id = $1 AND r.id = $2 AND r.status = ANY($3::text[])`, [tenantId, requestId, statuses])
  if (!stored) throw new WfError('gdpr.request.not_found', 'The active personal data request was not found')
  const { kind, hash } = requestSubject.parse(stored)
  const address = privacySubjectEmailSchema.safeParse(await secrets.getWithin(authority, privacyRequestAddress(tenantId, requestId)))
  if (!address.success || hash !== subjectHash(tenantId, address.data)) {
    throw new WfError('gdpr.subject_unavailable', 'The subject of the personal data request is unavailable')
  }
  return { kind, email: address.data, hash }
}

export function createPrivacySubmissionMatcher(database: Pick<DatabasePools, 'withTenant'>, secrets: Pick<SecretStore, 'getWithin'>,
  masterKey: InstallationKeySource) {
  const read = createPrivacySubmissionReader(database, secrets, masterKey)
  return (tenantId: string, id: string, consumer: (matches: readonly PrivacySubmissionMatch[], snapshot: SqlExecutor) => Promise<void> | void,
    options?: PrivacyMatchingOptions) => read(tenantId, id, async ({ tx, pages }) => {
    for await (const matches of pages()) await consumer(matches.map(({ id, formId, versionId, number }) => ({ id, formId, versionId, number })), tx)
  }, options)
}

export async function* matchingPages(tx: SqlExecutor, tenantId: string, email: string, emailHash: string, limit: number, signal?: AbortSignal) {
  let after: string | null = null
  for (;;) {
    signal?.throwIfAborted()
    const versions = await tx.query(`
      SELECT fv.id AS "versionId", fv.form_id AS "formId", fv.schema FROM core.form_versions fv
      WHERE fv.tenant_id = $1 AND ($2::text IS NULL OR fv.id > $2)
        AND EXISTS (SELECT 1 FROM core.submissions s WHERE s.tenant_id = $1 AND s.form_id = fv.form_id
          AND s.form_version_id = fv.id AND s.anonymized_at IS NULL)
      ORDER BY fv.id LIMIT $3
    `, [tenantId, after, publicationBatchSize])
    for (const version of versions) {
      const { formId, versionId, schema: stored } = publication.parse(version)
      const parsed = migrateSchema(stored)
      if (!parsed.success || checkStructural(parsed.data).some(issue => issue.severity === 'error')) {
        throw new WfError('gdpr.invalid_publication', 'A stored privacy publication is invalid')
      }
      const paths = [...emailPaths(parsed.data, parsed.data.pages.flatMap(page => page.children), '$')]
      yield* matchingVersion(tx, { tenantId, formId, versionId, email, emailHash, paths, limit }, signal)
      after = versionId
    }
    if (versions.length < publicationBatchSize) return
  }
}

async function* matchingVersion(tx: SqlExecutor, { tenantId, formId, versionId, email, emailHash, paths, limit }: {
  readonly tenantId: string; readonly formId: string; readonly versionId: string; readonly email: string; readonly emailHash: string
  readonly paths: readonly string[]; readonly limit: number
}, signal?: AbortSignal) {
  let after: string | null = null
  for (;;) {
    signal?.throwIfAborted()
    const rows = await tx.query(`
      SELECT s.id, s.form_id AS "formId", s.form_version_id AS "versionId", s.number::float8 AS number, s.revision::text AS revision
      FROM core.submissions s
      WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.form_version_id = $3 AND s.anonymized_at IS NULL
        AND ($4::text IS NULL OR s.id > $4)
        AND (s.respondent_email = $5::core.citext OR s.protected_email_hashes @> ARRAY[$8::text] OR EXISTS (
          SELECT 1 FROM unnest($6::text[]) AS target(path)
          CROSS JOIN LATERAL jsonb_path_query(s."values", target.path::jsonpath, '{}'::jsonb, true) AS candidate(value)
          WHERE jsonb_typeof(candidate.value) = 'string' AND lower(btrim(candidate.value #>> '{}')) = $5::text
        ))
      ORDER BY s.id LIMIT $7
    `, [tenantId, formId, versionId, after, email, paths, limit, emailHash])
    if (!rows.length) return
    const matches = rows.map(row => revisionedMatch.parse(row))
    signal?.throwIfAborted()
    yield matches
    if (matches.length < limit) return
    after = matches.at(-1)?.id ?? null
  }
}
