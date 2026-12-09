import { v } from '@oxog/vld'
import { digitizeJobId, localeSchema, newId, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { resolveDocumentProvider } from '../../documents/render-jobs.js'
import { startArchiveJobWorker } from '../../exports/response-worker.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { readVerifiedSourceBytes } from '../../files/verified-source.js'
import type { FormScope } from '../../forms/form-access.js'
import { requireTenantJobPermissions } from '../../tenancy/job-identity.js'
import { withTenantJobPlacement, type TenantJobAssignment } from '../../tenancy/job-placement.js'
import type { createTenantAi } from '../tenant-ai.js'
import type { BuilderAiEvent } from '../builder-loop.js'
import { readDigitizeDocxText } from './docx-text.js'
import type { DigitizePageImage } from './extract-pages.js'
import { digitizePdfImages, prepareDigitizeProposal } from './generate.js'
import { readDigitizeImagePage } from './image-sources.js'
import { claimDigitizeJob, requireDigitizeJobSources, writeDigitizeProgress } from './jobs.js'
import { readDigitizeSourceBytes } from './sources.js'

const write = 'core.ai.digitize'
const failed = 'core.ai.digitizeFail'
const payload = v.strictObject({ tenantId: tenantIdSchema, id: digitizeJobId })
type Job = v.infer<typeof payload>
type Gateway = Pick<ReturnType<typeof createTenantAi>, 'chat'>
type JobKernel = Pick<WrongformKernel, 'enabledTenantPlugins' | 'registries' | 'requests' | 'isCurrentPlugin'>
const requiredPermissions = new Set(['ai:use', 'forms:create'])
const terminalCodes = new Set([
  'ai.provider_unavailable', 'ai.proposal_invalid', 'auth.forbidden', 'tenant.not_found', 'tenant.suspended',
  'conflict.digitize_source_not_clean', 'conflict.stale', 'documents.not_found', 'workspace.not_found', 'plugin.unavailable',
  'quota.ai_tokens', 'validation.ai_configuration', 'validation.ai_request', 'validation.ai_tokens',
  'validation.digitize_empty', 'validation.digitize_source',
])

export function registerDigitizeRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('core.ai_digitize_requested', 'request-digitize', async ({ tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'ai_digitize') return
    const job = payload.parse({ tenantId, id: subject.id })
    signal.throwIfAborted()
    await jobQueue.send(write, job, { id: stableJobId('ai-digitize', job.tenantId, job.id), singletonKey: job.id,
      deadLetter: failed, retryLimit: 2, retryDelay: 15, heartbeatSeconds: 30, expireInSeconds: 10_800 })
  })
}

async function failJob(tx: SqlExecutor, { tenantId, id }: Job, code: string, attempt: string | null) {
  await tx.query(`
    UPDATE core.ai_digitize_jobs SET status = 'failed', attempt_id = NULL, failure_code = $3,
      revision = revision + 1, completed_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running') AND ($4::text IS NULL OR attempt_id = $4)
  `, [tenantId, id, code, attempt])
}

function staleAttempt() {
  return new WfError('ai.digitize_stale_attempt', 'A different execution owns the digitization job')
}

async function requireAttempt(tx: SqlExecutor, { tenantId, id }: Job, attempt: string) {
  const [current] = await tx.query(`
    SELECT id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2 AND attempt_id = $3 AND status = 'running'
  `, [tenantId, id, attempt])
  if (!current) throw staleAttempt()
}

export function createDigitizeJobWorker({ database, kernel, storage, gateway, assignment }: {
  readonly database: DatabasePools
  readonly kernel: JobKernel
  readonly storage: UploadStorageSelection | undefined
  readonly gateway: Gateway
  readonly assignment?: TenantJobAssignment
}) {
  const primary = assignment?.primary ?? database
  async function handle(raw: unknown, signal: AbortSignal) {
    const job = payload.parse(raw)
    const { tenantId, id } = job
    const attempt = newId('aij')
    signal.throwIfAborted()
    const inPlacement = <Result>(run: (tx: SqlExecutor, authority: SqlExecutor) => Promise<Result>) =>
      withTenantJobPlacement(database, assignment, tenantId, run)
    const record = await inPlacement(tx => claimDigitizeJob(tx, job, attempt))
    if (!record) return
    const { actor, workspaceId, fileId, sourceKind, mode, locale } = record
    const origin: Omit<FormScope, 'permissions'> = { tenantId, actor, requestId: id, locale, now: new Date() }

    async function checkAccess(tx: SqlExecutor, authority: SqlExecutor) {
      signal.throwIfAborted()
      await requireAttempt(tx, job, attempt)
      const permissions = await requireTenantJobPermissions(primary, authority, origin, requiredPermissions)
      const scope = { ...origin, permissions }
      return { scope, source: await requireDigitizeJobSources(tx, scope, workspaceId, id, { fileId, sourceKind }, authority) }
    }

    try {
      if (!storage) throw new WfError('plugin.unavailable', 'Private storage is required for digitization')
      const prepared = await inPlacement(async (tx, authority) => {
        const { scope, source } = await checkAccess(tx, authority)
        const rasterize = source.kind === 'pdf' ? (await resolveDocumentProvider(authority, kernel, tenantId))?.rasterize : undefined
        const enabled = await kernel.enabledTenantPlugins(tenantId, authority)
        const [tenant] = await authority.query("SELECT settings ->> 'locale' AS locale FROM core.tenants WHERE id = $1", [tenantId])
        return { scope, source, rasterize, enabled, tenantLocale: localeSchema.safeParse(tenant?.locale).data ?? locale }
      })
      if (!prepared) return
      const sourceFiles = prepared.source.kind === 'images' ? prepared.source.files : [prepared.source.file]
      const requireCurrentSource = async (tx: SqlExecutor, authority: SqlExecutor) => {
        const { source } = await checkAccess(tx, authority)
        const current = source.kind === 'images' ? source.files : [source.file]
        if (current.length !== sourceFiles.length || current.some((file, index) => {
          const previous = sourceFiles[index]
          return file.fileId !== previous?.fileId || file.sha256 !== previous.sha256 || file.mime !== previous.mime
        })) throw new WfError('conflict.stale', 'The digitization sources have changed')
      }
      const checkCurrentPlacement = async () => {
        const current = await inPlacement(async (tx, authority) => {
          await requireCurrentSource(tx, authority)
          return true
        })
        if (!current) throw staleAttempt()
      }
      const guarded: Gateway = {
        async *chat(scope, input) {
          await checkCurrentPlacement()
          signal.throwIfAborted()
          yield* gateway.chat(scope, input)
        },
      }
      await kernel.requests.run(prepared.scope, async () => {
        const { source, rasterize } = prepared
        let content: readonly DigitizePageImage[] | { readonly text: readonly string[] }
        if (source.kind === 'images') {
          const images = []
          for (const file of source.files) images.push(await readDigitizeImagePage(storage, file, signal))
          content = images
        } else if (source.kind === 'docx') {
          const document = await readVerifiedSourceBytes(storage, source.file, signal, 'DOCX')
          content = { text: await readDigitizeDocxText(document) }
        } else {
          if (!rasterize) throw new WfError('plugin.unavailable', 'A private PDF renderer is required for PDF digitization')
          const pdf = await readDigitizeSourceBytes(storage, source.file, signal)
          await checkCurrentPlacement()
          content = await digitizePdfImages(pdf, rasterize, signal)
        }
        const { extraction, events } = await prepareDigitizeProposal(guarded, kernel.registries, prepared.scope, content, {
          enabled: prepared.enabled, tenantLocale: prepared.tenantLocale, mode, locale, signal,
          async onPage({ page, total }) {
            if (!await inPlacement(tx => writeDigitizeProgress(tx, job, attempt, page, total))) throw staleAttempt()
          },
        })
        let proposal: Extract<BuilderAiEvent, { type: 'proposal' }> | undefined
        for await (const event of events) if (event.type === 'proposal') proposal = event
        if (!proposal?.base) throw new WfError('ai.proposal_invalid', 'No validated form proposal was returned')
        const result = JSON.stringify({ extraction, proposal })
        if (Buffer.byteLength(result) > 2 * 1024 * 1024) throw new WfError('validation.digitize_source', 'The form proposal is too large')
        await inPlacement(async (tx, authority) => {
          await requireCurrentSource(tx, authority)
          const stillEnabled = await kernel.enabledTenantPlugins(tenantId, authority)
          if (prepared.enabled.size !== stillEnabled.size || [...prepared.enabled].some(plugin => !stillEnabled.has(plugin))) {
            throw new WfError('conflict.stale', 'The available form types have changed')
          }
          const updated = await tx.query(`
            UPDATE core.ai_digitize_jobs SET status = 'ready', attempt_id = NULL, result = $4::text::jsonb,
              revision = revision + 1, completed_at = clock_timestamp()
            WHERE tenant_id = $1 AND id = $2 AND status = 'running' AND attempt_id = $3 RETURNING id
          `, [tenantId, id, attempt, result])
          if (!updated.length) throw staleAttempt()
        })
      })
    } catch (error) {
      if (signal.aborted || !(error instanceof WfError)) throw error
      if (error.code === 'ai.digitize_stale_attempt') return
      if (!terminalCodes.has(error.code)) throw error
      await inPlacement(tx => failJob(tx, job, error.code, attempt))
    }
  }

  return {
    handle,
    async markExhausted(raw: unknown) {
      const job = payload.parse(raw)
      await withTenantJobPlacement(database, assignment, job.tenantId, tx => failJob(tx, job, 'ai.provider_failed', null))
    },
  }
}

export function startDigitizeWorker(queue: WorkerJobQueue, job: ReturnType<typeof createDigitizeJobWorker>,
  report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write, failed }, job, report)
}
