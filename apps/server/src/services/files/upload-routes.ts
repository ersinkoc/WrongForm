import { v } from '@oxog/vld'
import { toProblem, WfError, type DatabasePools, type RequestContextStore, type SqlExecutor, type TenantContentRouter, type WrongformKernel } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { locateRespondentSession, unavailableRespondentSession, withLocatedRespondentSession, withRespondentSession } from '../respondent/session-access.js'
import type { ProtectedFileContent } from './protected-file-content.js'
import { createUploadFinalizer, type UploadCompletion } from './upload-finalize.js'
import { readUploadChunk } from './tus-body.js'
import { parseTusCreation, parseTusPatch, requireTusVersion, respondentFileIdSchema, tusCapabilities, TusProtocolError, tusVersion } from './tus-protocol.js'
import { appendUpload, readUploadRecord, removeRespondentAttachment, reserveUpload, terminateUpload, uploadIdSchema, uploadStorageFor, type UploadStorageSelection } from './upload-records.js'

const path = '/api/public/v1/uploads'
const resource = `${path}/{id}` as const
const idParameter = [{ in: 'path', name: 'id', required: true, schema: uploadIdSchema }] as const
const statusTitle = {
  400: 'Bad Request', 408: 'Request Timeout', 412: 'Precondition Failed',
  413: 'Content Too Large', 415: 'Unsupported Media Type',
} as const

function privateHeaders(): Headers {
  return new Headers({ 'Tus-Resumable': tusVersion, 'Cache-Control': 'no-store' })
}

function uploadState({ record, issue }: UploadCompletion, status: 200 | 201 | 204, requestId: string): Response {
  const headers = privateHeaders()
  headers.set('Upload-Offset', String(record.offset))
  headers.set('Upload-Expires', record.expiresAt.toUTCString())
  if (status === 201) headers.set('Location', `${path}/${record.id}`)
  if (status === 200) headers.set('Upload-Length', String(record.length))
  if (record.status === 'clean' || record.status === 'quarantined') {
    headers.set('X-WF-File-Id', record.fileId)
    headers.set('X-WF-File-Type', record.mime)
    headers.set('X-WF-File-Size', String(record.size))
  }
  if (record.status !== 'uploading') headers.set('X-WF-File-Status', record.status)
  if (record.status === 'quarantined' && record.scanPending) headers.set('X-WF-File-Scan', 'pending')
  if (issue) {
    headers.set('Content-Type', 'application/problem+json')
    const payload = toProblem(new WfError(issue, 'The file could not be accepted'), requestId)
    return Response.json(payload, { status: payload.status, headers })
  }
  return new Response(null, { status, headers })
}

function problem(error: unknown, requestId: string): Response {
  const headers = privateHeaders()
  headers.set('Content-Type', 'application/problem+json')
  if (error instanceof TusProtocolError) {
    const { status } = error
    if (status === 412) headers.set('Tus-Version', tusVersion)
    return Response.json({
      type: `https://wrongform.dev/errors/${error.code}`, status, title: statusTitle[status],
      detail: error.message, code: error.code, requestId,
    }, { status, headers })
  }
  const payload = toProblem(error, requestId)
  return Response.json(payload, { status: payload.status, headers })
}

const transferHeaders = {
  'Tus-Resumable': v.literal(tusVersion), 'Upload-Offset': v.string(), 'Upload-Expires': v.string(),
  'X-WF-File-Id': v.string(), 'X-WF-File-Type': v.string(), 'X-WF-File-Size': v.string(),
  'X-WF-File-Status': v.enum(['clean', 'quarantined', 'rejected']), 'X-WF-File-Scan': v.literal('pending'),
}
const versionFailure = { 412: { description: 'Unsupported tus protocol version', headers: { 'Tus-Version': v.literal(tusVersion) } } }
const resourceFailures = {
  401: { description: 'Missing, expired or invalid form session credential' },
  404: { description: 'Upload does not belong to this session' }, 410: { description: 'Upload expired or was terminated' },
  ...versionFailure,
}

export function createRespondentUploadRoutes({ database, requests, storage, completion, stagingCleanup, protection, scanFiles = false, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly storage: UploadStorageSelection
  readonly completion?: Pick<WrongformKernel, 'events' | 'hooks' | 'requests'>
  readonly scanFiles?: boolean
  readonly protection?: ProtectedFileContent
  readonly stagingCleanup?: (tenantId: string, uploadId: string) => Promise<void>
  readonly content?: Pick<TenantContentRouter, 'write' | 'referenceFileKey'>
}): readonly HttpRoute[] {
  const finalize = completion && createUploadFinalizer(completion, scanFiles, protection)
  const sessionOptions = { includeContacts: false, ...(content && { content }) }
  function routedProtection(tenantId: string, tx: SqlExecutor, authority: SqlExecutor) {
    if (tx === authority || !content) return undefined
    return {
      authority,
      reference: (version: number) => content.referenceFileKey(tenantId, authority, version),
      requireKey: () => {
        if (!protection || !finalize) throw new WfError('encryption.key_unavailable', 'Private attachment encryption is unavailable')
        return protection.requireKey(authority, tenantId)
      },
    }
  }
  async function cleanupAfterCommit(tenantId: string, result: UploadCompletion) {
    if (result.record.status === 'clean' || result.record.status === 'quarantined') {
      await stagingCleanup?.(tenantId, result.record.id).catch(() => {})
    }
  }

  function operation(perform: (event: HttpRequest, proof: Awaited<ReturnType<typeof locateRespondentSession>>) => Promise<Response>) {
    return async (event: HttpRequest) => {
      try {
        const { request } = event
        requireTusVersion(request.headers)
        const credential = request.headers.get('authorization')
        const id = respondentSessionIdSchema.safeParse(/^Bearer ([^.]+)\./iu.exec(credential ?? '')?.[1])
        if (!id.success) return unavailableRespondentSession()
        const proof = await locateRespondentSession(database, id.data, credential, requests.require().now, event.customDomain?.tenantId, content !== undefined)
        await event.consumeRateLimit({ namespace: 'respondent-upload-session', subject: id.data, limit: 300, windowMs: 60_000 })
        return await perform(event, proof)
      } catch (error) { return problem(error, event.requestId) }
    }
  }
  const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
    namespace: 'respondent-upload-ip', subject: clientIp ?? 'unavailable', limit: 600, windowMs: 60_000,
  })
  const capabilities = {
    method: 'options', summary: 'Discover resumable upload support',
    responses: { 204: { description: 'Supported versions and extensions', headers: {
      'Tus-Version': v.literal(tusVersion), 'Tus-Extension': v.string(), 'Tus-Max-Size': v.string(),
    } } }, handler: () => new Response(null, { status: 204, headers: tusCapabilities() }),
  } as const
  return [
    { ...capabilities, path, operationId: 'describeRespondentUploads' },
    { ...capabilities, path: resource, operationId: 'describeRespondentUpload', parameters: idParameter },
    {
      path, method: 'post', operationId: 'createRespondentUpload', summary: 'Start a resumable respondent upload', rateLimit,
      responses: {
        201: { description: 'Private upload location and acknowledged offset', headers: { ...transferHeaders, Location: v.string() } },
        400: { description: 'Malformed tus metadata or headers' }, 401: { description: 'Invalid form session' },
        402: { description: 'Organization storage limit reached' },
        404: { description: 'The capture being replaced is outside this field' },
        413: { description: 'The file exceeds field or session limits' }, 415: { description: 'Invalid chunk content type' },
        422: { description: 'The published field does not accept this upload' }, ...versionFailure,
      },
      handler: operation(async ({ request, requestId }, proof) => {
        const input = parseTusCreation(request.headers)
        const bytes = await readUploadChunk(request, input.contentLength, input.length)
        const now = new Date()
        const result = await withLocatedRespondentSession(database, proof, now, async (tx, respondent, _linkAtLimit, authority) => {
          const routed = routedProtection(proof.tenantId, tx, authority)
          const reserved = await reserveUpload(tx, authority, respondent, storage.name, input, now, routed?.requireKey)
          const record = await appendUpload(tx, respondent, storage, reserved, 0, bytes)
          return finalize ? finalize(tx, respondent, storage, record, routed) : { record }
        }, sessionOptions)
        await cleanupAfterCommit(proof.tenantId, result)
        return uploadState(result, 201, requestId)
      }),
    }, {
      path: resource, method: 'head', operationId: 'readRespondentUploadOffset', summary: 'Read an upload offset', parameters: idParameter, rateLimit,
      responses: { 200: { description: 'Upload length, offset and expiry', headers: { ...transferHeaders, 'Upload-Length': v.string() } }, ...resourceFailures },
      handler: operation(async ({ params, requestId }, proof) => {
        const now = requests.require().now
        const id = uploadIdSchema.parse(params.id)
        const record = await withLocatedRespondentSession(database, proof, now, (tx, respondent) => readUploadRecord(tx, respondent, id, now), sessionOptions)
        return uploadState({ record }, 200, requestId)
      }),
    }, {
      path: resource, method: 'patch', operationId: 'appendRespondentUpload', summary: 'Append a resumable upload chunk', parameters: idParameter, rateLimit,
      responses: {
        204: { description: 'Chunk written with new offset', headers: transferHeaders }, ...resourceFailures,
        400: { description: 'Malformed offset or content length' }, 408: { description: 'Upload body interrupted' },
        409: { description: 'Offset mismatch' }, 413: { description: 'Chunk larger than its available upload length' },
        415: { description: 'Invalid chunk content type' }, 422: { description: 'Completed file was rejected' },
      },
      handler: operation(async ({ request, params, requestId }, proof) => {
        const { offset, contentLength } = parseTusPatch(request.headers)
        const bytes = await readUploadChunk(request, contentLength)
        const now = new Date()
        const id = uploadIdSchema.parse(params.id)
        const appended = await withLocatedRespondentSession(database, proof, now, async (tx, respondent, _linkAtLimit, authority) => {
          const record = await readUploadRecord(tx, respondent, id, now, true)
          const existing = uploadStorageFor(storage, record.adapter)
          if (!existing) throw new WfError('plugin.unavailable', 'The upload storage is unavailable')
          const routed = routedProtection(proof.tenantId, tx, authority)
          const next = await appendUpload(tx, respondent, existing, record, offset, bytes, routed?.requireKey)
          return finalize ? finalize(tx, respondent, existing, next, routed) : { record: next }
        }, sessionOptions)
        await cleanupAfterCommit(proof.tenantId, appended)
        return uploadState(appended, 204, requestId)
      }),
    }, {
      path: resource, method: 'delete', operationId: 'terminateRespondentUpload', summary: 'Cancel a private upload', parameters: idParameter, rateLimit,
      responses: { 204: { description: 'Upload canceled' }, ...resourceFailures },
      handler: operation(async ({ params }, proof) => {
        const now = requests.require().now
        const id = uploadIdSchema.parse(params.id)
        await withLocatedRespondentSession(database, proof, now, async (tx, respondent) => {
          const record = await readUploadRecord(tx, respondent, id, now, true)
          await terminateUpload(tx, respondent, record)
        }, sessionOptions)
        return new Response(null, { status: 204, headers: privateHeaders() })
      }),
    },
    {
      path: '/api/public/v1/sessions/{id}/attachments/{fileId}', method: 'delete',
      operationId: 'removeRespondentAttachment', summary: 'Remove a completed attachment from the form session', rateLimit,
      parameters: [
        { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
        { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema },
      ],
      responses: {
        204: { description: 'Attachment removed' }, 401: { description: 'Invalid form session' },
        404: { description: 'Attachment does not belong to this session' }, 410: { description: 'Closed form link' },
      },
      async handler({ request, params, customDomain }) {
        const id = respondentSessionIdSchema.parse(params.id)
        const fileId = respondentFileIdSchema.parse(params.fileId)
        await withRespondentSession(database, id, request.headers.get('authorization'), requests.require().now, customDomain?.tenantId,
          (tx, respondent) => removeRespondentAttachment(tx, respondent, fileId), sessionOptions)
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
      },
    },
  ]
}
