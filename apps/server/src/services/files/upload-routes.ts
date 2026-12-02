import { v } from '@oxog/vld'
import { toProblem, type DatabasePools, type RequestContextStore } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { locateRespondentSession, unavailableRespondentSession, withLocatedRespondentSession } from '../respondent/session-access.js'
import { readUploadChunk } from './tus-body.js'
import { parseTusCreation, parseTusPatch, requireTusVersion, tusCapabilities, TusProtocolError, tusVersion } from './tus-protocol.js'
import { appendUpload, readUploadRecord, reserveUpload, terminateUpload, uploadIdSchema, type UploadRecord, type UploadStorage } from './upload-records.js'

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

function uploadState(record: UploadRecord, status: 200 | 201 | 204): Response {
  const headers = privateHeaders()
  headers.set('Upload-Offset', String(record.offset))
  headers.set('Upload-Expires', record.expiresAt.toUTCString())
  if (status === 201) headers.set('Location', `${path}/${record.id}`)
  if (status === 200) headers.set('Upload-Length', String(record.length))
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

const transferHeaders = { 'Tus-Resumable': v.literal(tusVersion), 'Upload-Offset': v.string(), 'Upload-Expires': v.string() }
const versionFailure = { 412: { description: 'Unsupported tus protocol version', headers: { 'Tus-Version': v.literal(tusVersion) } } }
const resourceFailures = {
  401: { description: 'Missing, expired or invalid form session credential' },
  404: { description: 'Upload does not belong to this session' }, 410: { description: 'Upload expired or was terminated' },
  ...versionFailure,
}

export function createRespondentUploadRoutes({ database, requests, storage }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly storage: UploadStorage
}): readonly HttpRoute[] {
  function operation(perform: (event: HttpRequest, proof: Awaited<ReturnType<typeof locateRespondentSession>>) => Promise<Response>) {
    return async (event: HttpRequest) => {
      try {
        const { request } = event
        requireTusVersion(request.headers)
        const credential = request.headers.get('authorization')
        const id = respondentSessionIdSchema.safeParse(/^Bearer ([^.]+)\./iu.exec(credential ?? '')?.[1])
        if (!id.success) return unavailableRespondentSession()
        const proof = await locateRespondentSession(database, id.data, credential, requests.require().now)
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
        413: { description: 'The file exceeds field or session limits' }, 415: { description: 'Invalid chunk content type' },
        422: { description: 'The published field does not accept this upload' }, ...versionFailure,
      },
      handler: operation(async ({ request }, proof) => {
        const input = parseTusCreation(request.headers)
        const bytes = await readUploadChunk(request, input.contentLength, input.length)
        const now = new Date()
        const record = await withLocatedRespondentSession(database, proof, now, async (tx, respondent) => {
          const reserved = await reserveUpload(tx, respondent, storage.name, input, now)
          return appendUpload(tx, respondent, storage, reserved, 0, bytes)
        })
        return uploadState(record, 201)
      }),
    }, {
      path: resource, method: 'head', operationId: 'readRespondentUploadOffset', summary: 'Read an upload offset', parameters: idParameter, rateLimit,
      responses: { 200: { description: 'Upload length, offset and expiry', headers: { ...transferHeaders, 'Upload-Length': v.string() } }, ...resourceFailures },
      handler: operation(async ({ params }, proof) => {
        const now = requests.require().now
        const id = uploadIdSchema.parse(params.id)
        return withLocatedRespondentSession(database, proof, now, async (tx, respondent) => uploadState(await readUploadRecord(tx, respondent, id, now), 200))
      }),
    }, {
      path: resource, method: 'patch', operationId: 'appendRespondentUpload', summary: 'Append a resumable upload chunk', parameters: idParameter, rateLimit,
      responses: {
        204: { description: 'Chunk written with new offset', headers: transferHeaders }, ...resourceFailures,
        400: { description: 'Malformed offset or content length' }, 408: { description: 'Upload body interrupted' },
        409: { description: 'Offset mismatch' }, 413: { description: 'Chunk larger than its available upload length' },
        415: { description: 'Invalid chunk content type' },
      },
      handler: operation(async ({ request, params }, proof) => {
        const { offset, contentLength } = parseTusPatch(request.headers)
        const bytes = await readUploadChunk(request, contentLength)
        const now = new Date()
        const id = uploadIdSchema.parse(params.id)
        const appended = await withLocatedRespondentSession(database, proof, now, async (tx, respondent) => {
          const record = await readUploadRecord(tx, respondent, id, now, true)
          return appendUpload(tx, respondent, storage, record, offset, bytes)
        })
        return uploadState(appended, 204)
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
        })
        return new Response(null, { status: 204, headers: privateHeaders() })
      }),
    },
  ]
}
