import { v } from '@oxog/vld'
import type { PluginNetContext } from '@wrongform/plugin-sdk'
import { accessToken, sheetInteger, sheetsApi, spreadsheetId } from './sheets-api.js'

export const sheetsOAuthCallback = '/api/v1/tenant/google-sheets/oauth/callback'
const authorizeEndpoint = 'https://accounts.google.com/o/oauth2/v2/auth'
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
const fileScope = 'https://www.googleapis.com/auth/drive.file'
const fileFields = 'spreadsheetId,properties(title),sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))'
const clientSettings = v.strictObject({
  publicOrigin: v.string(),
  clientId: v.string().min(1).max(512).regex(/^[A-Za-z0-9._-]+$/u),
  clientSecret: v.string().min(1).max(512),
})
const grantCode = v.strictObject({
  code: v.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/u),
  codeVerifier: v.string().regex(/^[A-Za-z0-9._~-]{43,128}$/u),
})
const token = v.object({
  access_token: accessToken, refresh_token: accessToken.optional(), token_type: v.string().regex(/^Bearer$/iu),
  expires_in: v.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 1000)), scope: v.string().max(2048).optional(),
})
const file = v.object({
  spreadsheetId,
  properties: v.object({ title: v.string() }),
  sheets: v.array(v.object({ properties: v.object({
    sheetId: sheetInteger, title: v.string(), sheetType: v.string(),
    gridProperties: v.object({ rowCount: sheetInteger.min(1), columnCount: sheetInteger.min(1) }).optional(),
  }) })),
})

export class SheetsOAuthError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'SheetsOAuthError'
  }
}

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/gu, '').replace(/\+/gu, '-').replace(/\//gu, '_')
}

export function createSheetsOAuthClient(net: PluginNetContext, settings: v.infer<typeof clientSettings>) {
  const parsed = clientSettings.safeParse(settings)
  const origin = parsed.success ? URL.parse(parsed.data.publicOrigin) : null
  if (!parsed.success || origin?.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new SheetsOAuthError('Invalid Google OAuth configuration')
  }
  const { clientId, clientSecret } = parsed.data
  const redirectUri = origin.origin + sheetsOAuthCallback

  async function googleJson(url: string, init: RequestInit, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted()
    let response: Response
    try {
      response = await net.fetch(url, { ...init, signal, redirect: 'error' })
    } catch {
      signal.throwIfAborted()
      throw new SheetsOAuthError('Google authorization request failed')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new SheetsOAuthError('Google authorization request was rejected', response.status)
    }
    try {
      return await response.json()
    } catch {
      signal.throwIfAborted()
      throw new SheetsOAuthError('Google returned an invalid authorization response')
    }
  }

  async function exchangeToken(parameters: Record<string, string>, signal: AbortSignal, previousRefresh?: string) {
    const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...parameters })
    const received = token.safeParse(await googleJson(tokenEndpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(),
    }, signal))
    if (!received.success) throw new SheetsOAuthError('Google OAuth did not confirm file access')
    const grant = received.data
    const refreshToken = grant.refresh_token ?? previousRefresh
    if (!refreshToken || (grant.scope === undefined ? !previousRefresh : grant.scope.trim() !== fileScope)) {
      throw new SheetsOAuthError('Google OAuth did not confirm file access')
    }
    return { accessToken: grant.access_token, refreshToken, expiresInSeconds: grant.expires_in }
  }

  return {
    async begin() {
      const state = base64Url(crypto.getRandomValues(new Uint8Array(32)))
      const codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
      const codeChallenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))))
      const url = new URL(authorizeEndpoint)
      url.search = new URLSearchParams({
        client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: fileScope, access_type: 'offline',
        prompt: 'consent', state, code_challenge_method: 'S256', code_challenge: codeChallenge,
      }).toString()
      return { authorizationUrl: url.href, state, codeVerifier }
    },
    exchange(proof: v.infer<typeof grantCode>, signal: AbortSignal) {
      const result = grantCode.safeParse(proof)
      if (!result.success) throw new SheetsOAuthError('Invalid Google OAuth code proof')
      return exchangeToken({ grant_type: 'authorization_code', redirect_uri: redirectUri,
        code: result.data.code, code_verifier: result.data.codeVerifier }, signal)
    },
    refresh(refreshToken: string, signal: AbortSignal) {
      if (!accessToken.safeParse(refreshToken).success) throw new SheetsOAuthError('Invalid Google OAuth refresh credential')
      return exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken }, signal, refreshToken)
    },
    async inspectFile(id: string, bearer: string, signal: AbortSignal) {
      if (!spreadsheetId.safeParse(id).success || !accessToken.safeParse(bearer).success) {
        throw new SheetsOAuthError('Invalid Google Sheets file check')
      }
      const url = new URL(sheetsApi + id)
      url.searchParams.set('fields', fileFields)
      const result = file.safeParse(await googleJson(url.href, { method: 'GET', headers: { Authorization: 'Bearer ' + bearer } }, signal))
      if (!result.success || result.data.spreadsheetId !== id) throw new SheetsOAuthError('Google returned invalid spreadsheet metadata')
      const tabs = result.data.sheets.flatMap(({ properties: { sheetId, title, sheetType, gridProperties } }) =>
        sheetType === 'GRID' && gridProperties ? [{ sheetId, title, ...gridProperties }] : [])
      return { spreadsheetId: id, title: result.data.properties.title, tabs }
    },
  }
}

export { accessToken as sheetsOAuthTokenSchema, spreadsheetId as sheetsSpreadsheetIdSchema }
