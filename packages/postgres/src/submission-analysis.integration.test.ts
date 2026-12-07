import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, DatabasePool, WrongformKernel } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSubmissionAnalysis, createSubmissionAnalysisPreviewRoute } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withLocalAiEval } from './local-ai-eval-fixture.js'
import { withTestDatabase } from './test-database.js'

const plugin = 'submission-analysis-fixtures'
const values = { story: 'Need an invoice', ignored: 'unselected text' }

async function seedSummaryOrganization(pool: DatabasePool) {
  await runCoreMigrations(pool)
  const masterKey = Buffer.alloc(32, 221)
  const identity = await seedRealtimeForm(pool, masterKey)
  const { tenantId, roleId } = identity
  const [membership] = await pool.query('SELECT user_id AS "userId" FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
  const { userId } = v.object({ userId: v.string() }).parse(membership)
  return { ...identity, masterKey, userId }
}

async function seedSummaryResponse(pool: DatabasePool, identity: Awaited<ReturnType<typeof seedSummaryOrganization>>, maxWords: number) {
  const { tenantId, formId } = identity
  const versionId = newId('fv')
  const submissionId = newId('sub')
  const nodeId = newId('nd')
  const schema = emptySchema('en')
  const page = schema.pages[0] ?? expect.unreachable()
  const publication = { ...schema, pages: [{ ...page, children: [nodeId] }], nodes: {
    [nodeId]: { id: nodeId, kind: 'field', type: `${plugin}/text`, typeVersion: 1, props: {}, layout: { span: 12 }, key: 'story' },
  }, settings: { ...schema.settings, ai: { summarize: { sources: ['story'], maxWords, autoRun: false } } } }
  await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest)
    VALUES ($1,'0.1.0','installed','core','{}')`, [plugin])
  await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
  await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'current',$5::jsonb,0,'fixture')`, [versionId, tenantId, formId, publication, { [plugin]: '0.1.0' }])
  await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
    VALUES ($1,$2,$3,$4,1,$5::jsonb,'{}')`, [submissionId, tenantId, formId, versionId, values])
  return { ...identity, submissionId }
}

function summaryPreview(
  kernel: WrongformKernel, gateway: Parameters<typeof createSubmissionAnalysisPreviewRoute>[1],
  { database, masterKey, submissionId, cookie, csrfToken }: Awaited<ReturnType<typeof seedSummaryResponse>>,
) {
  const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
  kernel.registries.fields.registerForReload(plugin, field)
  const fixtureKernel = {
    ...kernel,
    isCurrentPlugin: (id: string, candidate: string | null) => id === plugin ? candidate === null : kernel.isCurrentPlugin?.(id, candidate) === true,
  }
  const sessions = createIdentitySessions(database, { masterKey })
  const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
    rateLimiter: createRateLimiter(database, { secret: masterKey }),
    routes: [createSubmissionAnalysisPreviewRoute(fixtureKernel, gateway)],
  })
  return {
    invoke: createSubmissionAnalysis(fixtureKernel, gateway),
    post: (tag: string, authenticated = true) => app.fetch(new Request(`http://localhost/api/v1/submissions/${submissionId}/ai/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': tag,
        ...(authenticated && { Cookie: cookie, 'X-WF-CSRF': csrfToken }) }, body: JSON.stringify({ kind: 'summary' }),
    })),
  }
}

function responseEtag(submissionId: string, revision: string) {
  return `"${createHash('sha256').update(JSON.stringify(['submission', submissionId, revision])).digest('hex')}"`
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('authorizes manual analysis on the original publication and discards results after revision or permission changes', async () => {
  await withTestDatabase(async ({ pool }) => {
    const identity = await seedSummaryOrganization(pool)
    const fixture = await seedSummaryResponse(pool, identity, 4)
    const { database, tenantId, roleId, userId, submissionId } = fixture
    const permissions = (grants: readonly string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, grants])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const finished = async function* () {
        yield { type: 'text', delta: '{"summary":"An invoice is needed."}' } as const
        yield { type: 'done' } as const
      }
      const chat = vi.fn<(scope: { tenantId: string }, input: AiChatRequest) => AsyncIterable<AiChunk>>(finished)
      const { invoke, post } = summaryPreview(kernel, { chat }, fixture)
      const etag = responseEtag(submissionId, '1')
      const request = { submissionId, etag, kind: 'summary' } as const
      const run = (input = request) => kernel.requests.run({ tenantId, actor: { kind: 'user', id: userId }, locale: 'en', requestId: 'analysis-fixture',
        now: new Date(), permissions: { tenant: new Set(), workspaces: new Map() } }, () => invoke(input, AbortSignal.timeout(10_000)))
      await permissions(['submissions:read'])
      await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
      await permissions(['ai:use'])
      await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
      expect(chat).not.toHaveBeenCalled()
      await permissions(['ai:use', 'submissions:read'])
      await expect(run()).resolves.toEqual({ kind: 'summary', data: { summary: 'An invoice is needed.' } })
      expect(chat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tenantId, requireResponsePrivacy: true }),
        expect.objectContaining({ responseData: { values: { story: 'Need an invoice' }, sensitive: [] } }))
      chat.mockImplementationOnce(async function* () {
        await permissions(['submissions:read'])
        yield* finished()
      })
      await expect(run()).rejects.toMatchObject({ code: 'auth.forbidden' })
      await permissions(['ai:use', 'submissions:read'])
      chat.mockImplementationOnce(async function* () {
        await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
        yield* finished()
      })
      await expect(run()).rejects.toMatchObject({ code: 'conflict.stale' })
      await expect(run()).rejects.toMatchObject({ code: 'conflict.stale' })
      expect(chat).toHaveBeenCalledTimes(3)
      expect((await post(etag, false)).status).toBe(401)
      expect((await post(etag)).status).toBe(409)
      const preview = await post(responseEtag(submissionId, '2'))
      expect(preview.status).toBe(200)
      expect(preview.headers.get('cache-control')).toBe('no-store')
      expect(await preview.json()).toEqual({ kind: 'summary', data: { summary: 'An invoice is needed.' } })
      expect(await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
        .toEqual([{ values }])
    } finally { await kernel.stop() }
  })
}, 30_000)

const referenceModel = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && Boolean(referenceModel))(
  'previews a published response summary through the local Ollama provider', async () => {
    await withTestDatabase(async ({ pool }) => {
      const maxWords = 18
      const identity = await seedSummaryOrganization(pool)
      const { database, tenantId, roleId } = identity
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, roleId, ['ai:use', 'submissions:read']])
      await withLocalAiEval({ pool, database, tenantId, model: referenceModel, withPiiGuard: true }, async ({ kernel, gateway, digest }) => {
        if (!gateway || !digest) throw new Error('Expected the local reference model')
        const fixture = await seedSummaryResponse(pool, identity, maxWords)
        const { submissionId } = fixture
        const { post } = summaryPreview(kernel, gateway, fixture)
        const preview = await post(responseEtag(submissionId, '1'))
        if (!preview.ok) {
          const { code } = v.object({ code: v.string() }).parse(await preview.json())
          throw new Error(`The reference summary failed with HTTP ${preview.status} (${code})`)
        }
        expect(preview.status).toBe(200)
        expect(preview.headers.get('cache-control')).toBe('no-store')
        const { data: { summary } } = v.strictObject({
          kind: v.literal('summary'), data: v.strictObject({ summary: v.string().min(1) }),
        }).parse(await preview.json())
        expect(summary).toMatch(/\binvoice\b/i)
        expect(summary).not.toContain(values.ignored)
        const words = Array.from(new Intl.Segmenter('en', { granularity: 'word' }).segment(summary))
          .filter(part => part.isWordLike).length
        expect(words).toBeLessThanOrEqual(maxWords)
        expect(await pool.query('SELECT "values", revision::text AS revision FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
          .toEqual([{ values, revision: '1' }])
      })
    })
  }, 180_000,
)
