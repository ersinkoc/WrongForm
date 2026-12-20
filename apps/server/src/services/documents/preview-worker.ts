import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, RequestContext, SecretKeyRing, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { canQueuePdfWork, resolveDocumentProvider } from './render-jobs.js'

type PdfRendererDef = NonNullable<Awaited<ReturnType<typeof resolveDocumentProvider>>>
type PdfRenderInput = Parameters<PdfRendererDef['render']>[0]
type Rasterize = NonNullable<PdfRendererDef['rasterize']>
type PdfRasterOptions = Parameters<Rasterize>[1]
type PdfRasterPage = Awaited<ReturnType<Rasterize>>[number]

const maximumBytes = 44 * 1024 * 1024
const waitMs = 75_000
const job = v.strictObject({ tenantId: tenantIdSchema, id: v.string().uuid() })
const bytes = v.custom<Uint8Array>(value => value instanceof Uint8Array)
const version = v.number().int().positive()
const base64 = v.string().base64()
const dimensions = v.number().finite().nonnegative().max(500)
const printable = v.strictObject({
  html: v.string().min(1).max(2_000_000), assets: v.record(v.string(), base64),
  paper: v.enum(['A4', 'A5', 'Letter', 'Legal']), orientation: v.enum(['portrait', 'landscape']),
  marginsMm: v.strictObject({ top: dimensions, right: dimensions, bottom: dimensions, left: dimensions }),
  headerHtml: v.string().exactOptional(), firstPageHeaderHtml: v.string().exactOptional(),
  footerHtml: v.string().exactOptional(), metadataAt: v.string().exactOptional(),
})
const pageNumber = v.number().int().min(1).max(50)
const rasterOptions = v.strictObject({ dpi: v.number().int().min(72).max(200), pages: v.array(pageNumber).max(50).exactOptional(),
  maxSourcePages: pageNumber.exactOptional(), maxDimension: v.number().int().min(1).max(10_000).exactOptional() })
const request = v.union([
  v.strictObject({ kind: v.literal('pdf'), print: printable }),
  v.strictObject({ kind: v.literal('pages'), print: printable, options: rasterOptions }),
  v.strictObject({ kind: v.literal('raster'), pdf: base64, options: rasterOptions }),
])
const image = v.strictObject({ page: pageNumber, png: base64, widthPt: v.number().finite().positive(), heightPt: v.number().finite().positive() })
const result = v.union([
  v.strictObject({ kind: v.literal('pdf'), pdf: base64 }),
  v.strictObject({ kind: v.literal('pages'), pages: v.array(image).min(1).max(50) }),
])
const claimed = v.strictObject({ input: bytes, inputVersion: version, remainingMs: v.number().int().nonnegative() })
const state = v.strictObject({ status: v.enum(['queued', 'running', 'ready', 'failed']),
  output: bytes.nullable(), outputVersion: version.nullable() })

type Job = v.infer<typeof job>
type PreviewRequest = v.infer<typeof request>
type Keys = Pick<SecretKeyRing, 'encrypt' | 'decrypt'>
export type WorkerDocumentPreview = PdfRendererDef & {
  renderPages(print: PdfRenderInput, options: PdfRasterOptions, signal?: AbortSignal): Promise<readonly PdfRasterPage[]>
}
export interface PreviewBridge {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly keys: Keys
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly report: () => void
}

export async function resolvePreviewRenderer(authority: SqlExecutor, kernel: Parameters<typeof resolveDocumentProvider>[1],
  tenantId: string, bridge?: PreviewBridge) {
  const renderer = await resolveDocumentProvider(authority, kernel, tenantId)
  if (renderer || !bridge || !await canQueuePdfWork(authority, kernel, tenantId, true)) return renderer
  return workerDocumentPreview(bridge, tenantId)
}

function unavailable() {
  return new WfError('plugin.unavailable', 'PDF preview is unavailable')
}

function address({ tenantId, id }: Job, kind: 'input' | 'output') {
  return { tenantId, owner: 'document-preview', name: `${id}:${kind}` }
}

function serialize(value: unknown) {
  const text = JSON.stringify(value)
  if (Buffer.byteLength(text) > maximumBytes) throw unavailable()
  return text
}

function toBase64(bytes: Uint8Array) { return Buffer.from(bytes).toString('base64') }

function printForWorker(print: PdfRenderInput) {
  return { ...print, assets: Object.fromEntries(Object.entries(print.assets).map(([path, body]) => [path, toBase64(body)])) }
}

export function workerDocumentPreview({ database, content, keys, report }: PreviewBridge, tenantId: string): WorkerDocumentPreview {
  const withContent = <T>(run: (tx: SqlExecutor) => Promise<T>) => database.withTenant(tenantId,
    authority => content ? content.write(tenantId, authority, run) : run(authority))

  async function run(input: PreviewRequest, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const deadline = AbortSignal.timeout(waitMs)
    const waiting = signal ? AbortSignal.any([signal, deadline]) : deadline
    const data = { tenantId, id: randomUUID() }
    const protectedInput = keys.encrypt(address(data, 'input'), serialize(input))
    let queued = false
    try {
      await withContent(async tx => {
        // Serialize admission per tenant in its current content database.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1508))', [tenantId])
        waiting.throwIfAborted()
        const [accepted] = await tx.query(`INSERT INTO core.document_preview_jobs (tenant_id, id, input, input_version, expires_at)
          SELECT $1::text, $2::uuid, $3::bytea, $4::int, clock_timestamp() + $5::int * interval '1 millisecond'
          WHERE (SELECT count(*) FROM core.document_preview_jobs WHERE tenant_id = $1 AND expires_at > clock_timestamp()) < 4
          RETURNING id`, [tenantId, data.id, protectedInput.ciphertext, protectedInput.keyVersion, waitMs])
        if (!accepted) throw unavailable()
      })
      queued = true
      for (;;) {
        waiting.throwIfAborted()
        const [raw] = await withContent(tx => tx.query(`SELECT status, output, output_version AS "outputVersion"
          FROM core.document_preview_jobs WHERE tenant_id = $1 AND id = $2 AND expires_at > clock_timestamp()`, [tenantId, data.id]))
        const row = state.safeParse(raw)
        if (!row.success || row.data.status === 'failed') throw unavailable()
        if (row.data.status === 'ready') {
          const { output, outputVersion } = row.data
          if (!output || !outputVersion) throw unavailable()
          waiting.throwIfAborted()
          return result.parse(JSON.parse(keys.decrypt(address(data, 'output'), output, outputVersion)))
        }
        await pause(250, undefined, { signal: waiting })
      }
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof WfError) && !deadline.aborted) report()
      throw unavailable()
    } finally {
      if (queued) await withContent(tx => tx.query('DELETE FROM core.document_preview_jobs WHERE tenant_id = $1 AND id = $2',
        [tenantId, data.id])).catch(report)
    }
  }

  async function pages(input: Extract<PreviewRequest, { kind: 'pages' | 'raster' }>, signal?: AbortSignal) {
    const output = await run(input, signal)
    if (output.kind !== 'pages') throw unavailable()
    return output.pages.map(({ png, ...page }) => ({ ...page, png: Buffer.from(png, 'base64') }))
  }

  return {
    name: 'chromium', fullName: 'pdf-chromium/chromium', pluginId: 'pdf-chromium', configSchema: v.strictObject({}),
    async render(print, _config, signal) {
      const output = await run({ kind: 'pdf', print: printForWorker(print) }, signal)
      if (output.kind !== 'pdf') throw unavailable()
      return Buffer.from(output.pdf, 'base64')
    },
    rasterize: (pdf, options, _config, signal) => pages({ kind: 'raster', pdf: toBase64(pdf), options }, signal),
    renderPages: (print, options, signal) => pages({ kind: 'pages', print: printForWorker(print), options }, signal),
  }
}

export function createDocumentPreviewWorker({ database, keys, requests, resolve, assignment }: {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly keys: Keys
  readonly requests: Pick<WrongformKernel['requests'], 'run'>
  readonly resolve: (authority: SqlExecutor, tenantId: string) => Promise<PdfRendererDef | undefined>
  readonly assignment?: TenantJobAssignment
}) {
  return async (current: Job, signal: AbortSignal) => {
    signal.throwIfAborted()
    const args = [current.tenantId, current.id] as const
    const claim = await withTenantJobPlacement(database, assignment, current.tenantId, async (tx, authority) => {
      const [row] = await tx.query(`UPDATE core.document_preview_jobs SET status = 'running'
        WHERE tenant_id = $1 AND id = $2 AND status = 'queued' AND expires_at > clock_timestamp()
        RETURNING input, input_version AS "inputVersion",
          GREATEST(0, floor(extract(epoch FROM expires_at - clock_timestamp()) * 1000)::int) AS "remainingMs"`, args)
      if (row) return { ...claimed.parse(row), renderer: await resolve(authority, current.tenantId) }
    })
    if (!claim) return false
    try {
      const { renderer } = claim
      if (!renderer) throw unavailable()
      const decoded = request.parse(JSON.parse(keys.decrypt(address(current, 'input'), claim.input, claim.inputVersion)))
      const config = renderer.configSchema.parse({})
      signal.throwIfAborted()
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(claim.remainingMs)])
      const scope: RequestContext = { tenantId: current.tenantId, requestId: current.id, actor: { kind: 'system' },
        now: new Date(), locale: 'en', permissions: { tenant: new Set(), workspaces: new Map() } }
      let pdf: Uint8Array
      if (decoded.kind === 'raster') pdf = Buffer.from(decoded.pdf, 'base64')
      else {
        const { assets, headerHtml, firstPageHeaderHtml, footerHtml, metadataAt, ...print } = decoded.print
        pdf = await requests.run(scope, () => renderer.render({ ...print,
          assets: Object.fromEntries(Object.entries(assets).map(([path, body]) => [path, Buffer.from(body, 'base64')])),
          ...(headerHtml !== undefined && { headerHtml }), ...(firstPageHeaderHtml !== undefined && { firstPageHeaderHtml }),
          ...(footerHtml !== undefined && { footerHtml }), ...(metadataAt !== undefined && { metadataAt }),
        }, config, bounded))
      }
      if (!isDocumentPdf(pdf)) throw unavailable()
      let output: v.infer<typeof result>
      if (decoded.kind === 'pdf') output = { kind: 'pdf', pdf: toBase64(pdf) }
      else {
        const { rasterize } = renderer
        if (!rasterize) throw unavailable()
        const { pages, dpi, maxSourcePages, maxDimension } = decoded.options
        const rendered = await requests.run(scope, () => rasterize(pdf, { dpi, ...(pages && { pages }),
          ...(maxSourcePages !== undefined && { maxSourcePages }), ...(maxDimension !== undefined && { maxDimension }) }, config, bounded))
        output = { kind: 'pages', pages: rendered.map(({ png, ...page }) => ({ ...page, png: toBase64(png) })) }
      }
      bounded.throwIfAborted()
      const secured = keys.encrypt(address(current, 'output'), serialize(result.parse(output)))
      await withTenantJobPlacement(database, assignment, current.tenantId, tx => tx.query(`UPDATE core.document_preview_jobs
        SET status = 'ready', input = NULL, input_version = NULL, output = $3, output_version = $4
        WHERE tenant_id = $1 AND id = $2 AND status = 'running' AND expires_at > clock_timestamp()`,
      [...args, secured.ciphertext, secured.keyVersion]))
    } catch {
      await withTenantJobPlacement(database, assignment, current.tenantId, tx => tx.query(`UPDATE core.document_preview_jobs
        SET status = 'failed', input = NULL, input_version = NULL
        WHERE tenant_id = $1 AND id = $2 AND status = 'running'`, args))
    }
    return true
  }
}

export function startDocumentPreviewWorker(database: Pick<DatabasePools, 'withPlatform'>,
  handle: ReturnType<typeof createDocumentPreviewWorker>, report: () => void, assignedTenant?: string) {
  const controller = new AbortController()
  const { signal } = controller
  let nextPrune = 0
  const run = async () => {
    while (!signal.aborted) {
      try {
        if (Date.now() >= nextPrune) {
          await database.withPlatform('jobs', tx => tx.query(`DELETE FROM core.document_preview_jobs p USING (
            SELECT tenant_id, id FROM core.document_preview_jobs WHERE expires_at <= clock_timestamp()
            AND ($1::text IS NULL OR tenant_id = $1) ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
          ) expired WHERE p.tenant_id = expired.tenant_id AND p.id = expired.id`, [assignedTenant ?? null]))
          nextPrune = Date.now() + 60_000
        }
        const [candidate] = await database.withPlatform('jobs', tx => tx.query(`SELECT p.tenant_id AS "tenantId", p.id::text
          FROM core.document_preview_jobs p JOIN core.tenants t ON t.id = p.tenant_id
          WHERE p.status = 'queued' AND p.expires_at > clock_timestamp() AND t.status = 'active'
          AND (($1::text IS NULL AND t.db_target = 'shared') OR p.tenant_id = $1)
          ORDER BY p.expires_at, p.tenant_id, p.id LIMIT 1`, [assignedTenant ?? null]))
        if (candidate && await handle(job.parse(candidate), signal)) continue
      } catch {
        if (!signal.aborted) report()
      }
      await pause(500, undefined, { signal }).catch(() => undefined)
    }
  }
  const stopped = run()
  return async () => { controller.abort(); await stopped }
}
