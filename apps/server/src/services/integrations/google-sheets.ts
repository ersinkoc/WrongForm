import { v } from '@oxog/vld'
import { appendAudit, createOpaqueToken, digestOpaqueToken, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { SecretKeyRing, SecretStore, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { createSheetsRowClient, SheetsRowError } from '@wrongform/plugin-sheets-google'
import { createSheetsOAuthClient, SheetsOAuthError, sheetsOAuthCallback, sheetsOAuthTokenSchema, sheetsSpreadsheetIdSchema } from '@wrongform/plugin-sheets-google/oauth'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import { requireDocumentNavigation } from '../../http/navigation-context.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { readSessionCredentials, readUniqueCookie } from '../../http/security.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { runPublishedContribution } from '../respondent/published-contributions.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { googleSheetsMappingRoutes } from './google-sheets-mappings.js'

const base = '/api/v1/tenant/google-sheets'
const proofCookie = '__Host-wf_sheets_connect'
const cookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Lax'
const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const auth = { authentication: 'required' } as const
const connectionSchema = v.strictObject({
  spreadsheetId: sheetsSpreadsheetIdSchema,
  refreshToken: sheetsOAuthTokenSchema,
  configurationBinding: v.string().regex(/^[0-9a-f]{64}$/u),
  revision: opaqueTokenSchema,
})
const proofRow = v.strictObject({
  spreadsheet_id: sheetsSpreadsheetIdSchema,
  verifier: v.custom<Uint8Array>(value => value instanceof Uint8Array),
  key_version: v.number().int().positive(),
})
const codeSchema = v.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/u)
const denialSchema = v.literal('access_denied')
const authorizeBody = v.strictObject({ spreadsheetId: sheetsSpreadsheetIdSchema })
const statusResponse = v.strictObject({ connected: v.boolean(), spreadsheetId: sheetsSpreadsheetIdSchema.nullable() })
const authorizeResponse = v.strictObject({ authorizationUrl: v.string() })
const tabsResponse = v.strictObject({
  spreadsheetId: sheetsSpreadsheetIdSchema, title: v.string(), tabs: v.array(v.strictObject({
    sheetId: v.number().int().nonnegative(), title: v.string(),
    rowCount: v.number().int().positive(), columnCount: v.number().int().positive(),
  })),
})

export const googleSheetsConnectionAddress = (tenantId: string) => ({ tenantId, owner: 'sheets-google', name: 'connection' })
const verifierAddress = (tenantId: string, stateHash: string) => ({ tenantId, owner: 'sheets-google', name: 'oauth-state:' + stateHash })

function returnToSettings(result?: 'cancelled' | 'unavailable') {
  return new Response(null, { status: 303, headers: { ...privateHeaders,
    Location: '/admin/settings/plugins' + (result ? '?sheets=' + result : ''),
    'Set-Cookie': `${proofCookie}=; ${cookieAttributes}; Max-Age=0` } })
}

function invalidProof(): never {
  throw new WfError('validation.google_sheets_oauth', 'The Google authorization request is missing, invalid or expired')
}

function changedConnection(): never {
  throw new WfError('conflict.google_sheets_connection_changed', 'The Google Sheets connection changed during the request')
}

function browserBinding(request: Request, proof: string) {
  const session = readSessionCredentials(request).token
  if (!session) return invalidProof()
  return canonicalJsonHash([digestOpaqueToken(session), digestOpaqueToken(proof)])
}

function runGoogle<Result>(request: Request, call: (signal: AbortSignal) => Promise<Result>) {
  return runPublishedContribution(request.signal, 10_000, call).catch(() => {
    throw new WfError('plugin.unavailable', 'Google Sheets could not verify the configured connection')
  })
}

interface GoogleSheetsCredentials {
  readonly clientId: string
  readonly clientSecret: string
  readonly net: Parameters<typeof createSheetsOAuthClient>[0]
}

function configurationBinding(publicOrigin: string, { clientId, clientSecret }: GoogleSheetsCredentials) {
  return canonicalJsonHash([new URL(publicOrigin).origin, clientId, clientSecret])
}

function configuredOAuth(publicOrigin: string, { clientId, clientSecret, net }: GoogleSheetsCredentials) {
  return createSheetsOAuthClient(net, { publicOrigin, clientId, clientSecret })
}

export function readGoogleSheetsConnection(raw: string | null, binding: string) {
  if (!raw) return null
  const connection = connectionSchema.parse(JSON.parse(raw))
  return connection.configurationBinding === binding ? connection : null
}

export function createGoogleSheetsDeliveryTransport(publicOrigin: string, credentials: GoogleSheetsCredentials) {
  const { refresh } = configuredOAuth(publicOrigin, credentials)
  const { write } = createSheetsRowClient(credentials.net)
  return {
    binding: configurationBinding(publicOrigin, credentials), refresh, write,
    permanentlyRejected(error: unknown) {
      return (error instanceof SheetsRowError && !error.retryable) ||
        (error instanceof SheetsOAuthError && error.status !== undefined && [400, 401, 403, 404].includes(error.status))
    },
  }
}

interface GoogleSheetsOptions {
  readonly kernel: TenantManagementKernel
  readonly secrets: Pick<SecretStore, 'getWithin' | 'putWithin'>
  readonly secretKeys: SecretKeyRing
  readonly publicOrigin: string
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly credentials?: GoogleSheetsCredentials
}

export function createGoogleSheetsRoutes({ kernel, secrets, secretKeys, publicOrigin, credentials, content }: GoogleSheetsOptions): HttpRoute[] {
  const origin = new URL(publicOrigin).origin
  const provider = credentials && {
    binding: configurationBinding(publicOrigin, credentials), oauth: configuredOAuth(publicOrigin, credentials),
  }
  const manager = tenantManagement(kernel, 'tenant:manage', 'session')

  function installationRequest(event: HttpRequest) {
    if (!provider || event.customDomain || new URL(event.request.url).origin !== origin) {
      throw new WfError('http.not_found', 'The requested route was not found')
    }
    return { request: event.request, ...provider }
  }

  async function inspectTarget(event: HttpRequest, expectedRevision?: string) {
    const { request, binding, oauth } = installationRequest(event)
    const connection = await manager.read(async (tx, scope) => readGoogleSheetsConnection(await secrets.getWithin(tx, googleSheetsConnectionAddress(scope.tenantId)), binding))
    if (!connection) throw new WfError('http.not_found', 'No active Google Sheets connection was found')
    if (expectedRevision && connection.revision !== expectedRevision) return changedConnection()
    const grant = await runGoogle(request, signal => oauth.refresh(connection.refreshToken, signal))
    await manager.mutate(async (tx, scope) => {
      const address = googleSheetsConnectionAddress(scope.tenantId)
      await tx.query('SELECT name FROM core.secrets WHERE tenant_id = $1 AND owner = $2 AND name = $3 FOR UPDATE',
        [address.tenantId, address.owner, address.name])
      const current = readGoogleSheetsConnection(await secrets.getWithin(tx, address), binding)
      if (!current || current.revision !== connection.revision) return changedConnection()
      if (current.refreshToken === grant.refreshToken) return
      if (current.refreshToken !== connection.refreshToken) return changedConnection()
      await secrets.putWithin(tx, address, JSON.stringify({ ...current, refreshToken: grant.refreshToken }))
    })
    const file = await runGoogle(request, signal => oauth.inspectFile(connection.spreadsheetId, grant.accessToken, signal))
    await manager.read(async (tx, scope) => {
      const current = await readGoogleSheetsConnection(await secrets.getWithin(tx, googleSheetsConnectionAddress(scope.tenantId)), binding)
      if (current?.revision !== connection.revision) return changedConnection()
    })
    return file
  }

  async function readTarget(event: HttpRequest, tx: SqlExecutor, tenantId: string) {
    const { binding } = installationRequest(event)
    const connection = readGoogleSheetsConnection(await secrets.getWithin(tx, googleSheetsConnectionAddress(tenantId)), binding)
    return connection && { spreadsheetId: connection.spreadsheetId, revision: connection.revision }
  }

  return [
    { ...auth, method: 'get', path: base, operationId: 'getGoogleSheetsConnection', summary: 'Read the organization Google Sheets connection',
      responses: { 200: { description: 'Connection status and selected spreadsheet ID', schema: statusResponse } },
      async handler(event) {
        const { binding } = installationRequest(event)
        const connection = await manager.read(async (tx, scope) => readGoogleSheetsConnection(await secrets.getWithin(tx, googleSheetsConnectionAddress(scope.tenantId)), binding))
        return jsonResponse({ connected: connection !== null, spreadsheetId: connection?.spreadsheetId ?? null }, 200, privateHeaders)
      },
    },
    jsonBodyRoute({ ...auth, method: 'post', path: `${base}/authorize`, operationId: 'authorizeGoogleSheetsConnection',
      summary: 'Start consent for the selected spreadsheet', body: authorizeBody, maxBodyBytes: 1024,
      responses: { 200: { description: 'Google authorization URL', schema: authorizeResponse } },
    }, async (event, { spreadsheetId }) => {
      const { request, binding, oauth } = installationRequest(event)
      const browserProof = createOpaqueToken()
      const browserHash = browserBinding(request, browserProof)
      const { authorizationUrl, state, codeVerifier } = await oauth.begin()
      const stateHash = digestOpaqueToken(state)
      await manager.mutate(async (tx, scope) => {
        const { ciphertext, keyVersion } = secretKeys.encrypt(verifierAddress(scope.tenantId, stateHash), codeVerifier)
        await tx.query(`
          INSERT INTO core.google_sheets_oauth_states (tenant_id, actor_id, state_hash, browser_hash, configuration_binding,
            spreadsheet_id, verifier, key_version, expires_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, statement_timestamp() + interval '5 minutes')
          ON CONFLICT (tenant_id) DO UPDATE SET actor_id = EXCLUDED.actor_id, state_hash = EXCLUDED.state_hash,
            browser_hash = EXCLUDED.browser_hash, configuration_binding = EXCLUDED.configuration_binding,
            spreadsheet_id = EXCLUDED.spreadsheet_id, verifier = EXCLUDED.verifier,
            key_version = EXCLUDED.key_version, expires_at = EXCLUDED.expires_at, consumed_at = NULL
        `, [scope.tenantId, scope.actor.id, stateHash, browserHash, binding, spreadsheetId, ciphertext, keyVersion])
      })
      return jsonResponse({ authorizationUrl }, 200, { ...privateHeaders,
        'Set-Cookie': `${proofCookie}=${browserProof}; ${cookieAttributes}; Max-Age=300` })
    }),
    { ...auth, method: 'get', path: sheetsOAuthCallback, operationId: 'completeGoogleSheetsConnection', summary: 'Finish Google Sheets consent',
      parameters: [{ in: 'query', name: 'code', required: false, schema: codeSchema },
        { in: 'query', name: 'error', required: false, schema: denialSchema },
        { in: 'query', name: 'state', required: true, schema: opaqueTokenSchema }],
      responses: { 303: { description: 'Return to organization integration settings' },
        403: { description: 'Missing permission or unsuitable browser navigation context' }, 422: { description: 'Invalid or expired consent' } },
      async handler(event) {
        const { request, binding, oauth } = installationRequest(event)
        if (request.method === 'HEAD') return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'GET' } })
        requireDocumentNavigation(request.headers, 'Open the Google Sheets consent return as a page')
        const { searchParams } = new URL(request.url)
        const state = opaqueTokenSchema.safeParse(searchParams.get('state'))
        const code = codeSchema.safeParse(searchParams.get('code'))
        const denied = searchParams.get('error') === 'access_denied'
        const proof = opaqueTokenSchema.safeParse(readUniqueCookie(request, proofCookie))
        if (!state.success || code.success === denied || !proof.success) {
          return invalidProof()
        }
        const stateHash = digestOpaqueToken(state.data)
        const browserHash = browserBinding(request, proof.data)
        const { spreadsheetId, codeVerifier } = await manager.mutate(async (tx, scope) => {
          const [row] = await tx.query(`
            UPDATE core.google_sheets_oauth_states SET consumed_at = statement_timestamp()
            WHERE tenant_id = $1 AND actor_id = $2 AND state_hash = $3 AND browser_hash = $4
              AND configuration_binding = $5 AND consumed_at IS NULL AND expires_at > statement_timestamp()
            RETURNING spreadsheet_id, verifier, key_version
          `, [scope.tenantId, scope.actor.id, stateHash, browserHash, binding])
          if (!row) return invalidProof()
          const { spreadsheet_id: spreadsheetId, verifier, key_version: version } = proofRow.parse(row)
          return { spreadsheetId, codeVerifier: secretKeys.decrypt(verifierAddress(scope.tenantId, stateHash), verifier, version) }
        })
        if (!code.success) return returnToSettings('cancelled')
        const grant = await runGoogle(request, async signal => {
          const exchanged = await oauth.exchange({ code: code.data, codeVerifier }, signal)
          await oauth.inspectFile(spreadsheetId, exchanged.accessToken, signal)
          return exchanged
        }).catch(() => null)
        if (!grant) return returnToSettings('unavailable')
        await manager.mutate(async (tx, scope) => {
          const [current] = await tx.query(`
            SELECT state_hash FROM core.google_sheets_oauth_states
            WHERE tenant_id = $1 AND actor_id = $2 AND state_hash = $3 AND consumed_at IS NOT NULL
          `, [scope.tenantId, scope.actor.id, stateHash])
          if (!current) return changedConnection()
          await secrets.putWithin(tx, googleSheetsConnectionAddress(scope.tenantId), JSON.stringify({
            spreadsheetId, refreshToken: grant.refreshToken, configurationBinding: binding, revision: createOpaqueToken(),
          }))
          await appendAudit(tx, {
            tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'integration.google_sheets_connected',
            subject: { type: 'tenant', id: scope.tenantId }, data: {}, occurredAt: scope.now.toISOString(),
          })
        })
        return returnToSettings()
      },
    },
    { ...auth, method: 'get', path: `${base}/tabs`, operationId: 'listGoogleSheetsTabs', summary: 'List authorized spreadsheet tabs',
      responses: { 200: { description: 'Grid tab metadata for the selected spreadsheet', schema: tabsResponse } },
      async handler(event) {
        if (installationRequest(event).request.method === 'HEAD') return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'GET' } })
        return jsonResponse(await inspectTarget(event), 200, privateHeaders)
      },
    },
    ...googleSheetsMappingRoutes({ kernel, readTarget, inspectTarget, ...(content && { content }) }),
  ]
}
