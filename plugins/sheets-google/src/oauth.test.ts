import { expect, test, vi } from 'vitest'
import { createSheetsOAuthClient } from './oauth.js'

const publicOrigin = 'https://forms.example.test'
const callback = publicOrigin + '/api/v1/tenant/google-sheets/oauth/callback'
const credentials = { clientId: 'fixture.apps.googleusercontent.com', clientSecret: 'fixture-secret', publicOrigin }
const verifier = 'a'.repeat(43)
const scope = 'https://www.googleapis.com/auth/drive.file'
const access = { access_token: 'fixture-access', token_type: 'Bearer', expires_in: 3600 }
const grant = { ...access, refresh_token: 'fixture-refresh', scope }
const tokenUrl = 'https://oauth2.googleapis.com/token'
const signal = AbortSignal.timeout(10_000)

function fixture(value: unknown = grant) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json(value))
  return { fetch, client: createSheetsOAuthClient({ fetch }, credentials) }
}

test('builds a file-only consent URL with a fixed callback and independent S256 state proof', async () => {
  const { client, fetch } = fixture()
  const [first, second] = await Promise.all([client.begin(), client.begin()])
  const url = new URL(first.authorizationUrl)
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  const { state, codeVerifier } = first
  expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/u)
  expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/u)
  expect(state).not.toBe(second.state)
  expect(codeVerifier).not.toBe(second.codeVerifier)
  expect(state).not.toBe(codeVerifier)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier)))
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: credentials.clientId, response_type: 'code', redirect_uri: callback, scope, access_type: 'offline',
    prompt: 'consent', state, code_challenge_method: 'S256', code_challenge: btoa(String.fromCharCode(...hash)).replace(/=/gu, '').replace(/\+/gu, '-').replace(/\//gu, '_'),
  })
  expect(fetch).not.toHaveBeenCalled()
})

test('exchanges the code and original verifier only at the fixed Google token endpoint', async () => {
  const { client, fetch } = fixture()
  await expect(client.exchange({ code: '4/fixture-code', codeVerifier: verifier }, signal)).resolves.toEqual({
    accessToken: 'fixture-access', refreshToken: 'fixture-refresh', expiresInSeconds: 3600,
  })
  const [url, options] = fetch.mock.calls[0] ?? expect.unreachable('Expected an OAuth exchange')
  expect(url).toBe(tokenUrl)
  expect(options).toMatchObject({ method: 'POST', signal, redirect: 'error' })
  expect(Object.fromEntries(new URLSearchParams(String(options?.body)))).toEqual({
    grant_type: 'authorization_code', client_id: credentials.clientId, client_secret: credentials.clientSecret,
    redirect_uri: callback, code: '4/fixture-code', code_verifier: verifier,
  })
})

test('refreshes an existing file grant when Google omits an unchanged scope and refresh token', async () => {
  const { client, fetch } = fixture(access)
  await expect(client.refresh('fixture-refresh', signal)).resolves.toEqual({
    accessToken: 'fixture-access', refreshToken: 'fixture-refresh', expiresInSeconds: 3600,
  })
  const [url, options] = fetch.mock.calls[0] ?? expect.unreachable('Expected a token refresh')
  expect(url).toBe(tokenUrl)
  expect(Object.fromEntries(new URLSearchParams(String(options?.body)))).toEqual({
    client_id: credentials.clientId, client_secret: credentials.clientSecret, grant_type: 'refresh_token', refresh_token: 'fixture-refresh',
  })
})

test.each([
  { ...grant, scope: scope + ' https://www.googleapis.com/auth/spreadsheets' },
  { ...grant, scope: undefined },
  { ...grant, refresh_token: undefined },
  { ...grant, token_type: 'Basic' },
])('rejects unusable or overbroad authorization grants', async response => {
  const { client } = fixture(response)
  await expect(client.exchange({ code: 'fixture-code', codeVerifier: verifier }, signal)).rejects.toThrow('Google OAuth did not confirm file access')
})

test('accepts a rotated refresh token and rejects an explicitly broadened refreshed grant', async () => {
  const { client, fetch } = fixture()
  await expect(client.refresh('older-refresh', signal)).resolves.toMatchObject({ refreshToken: 'fixture-refresh' })
  fetch.mockResolvedValueOnce(Response.json({ ...grant, scope: 'https://www.googleapis.com/auth/drive' }))
  await expect(client.refresh('fixture-refresh', signal)).rejects.toThrow('Google OAuth did not confirm file access')
})

test('checks selected spreadsheet metadata without loading any worksheet cells', async () => {
  const { client, fetch } = fixture({ spreadsheetId: 'fixture-file', properties: { title: 'Responses' }, sheets: [
    { properties: { sheetId: 7, title: 'Form intake', sheetType: 'GRID', gridProperties: { rowCount: 100, columnCount: 20 } } },
    { properties: { sheetId: 8, title: 'Chart', sheetType: 'OBJECT' } },
  ] })
  await expect(client.inspectFile('fixture-file', access.access_token, signal)).resolves.toEqual({
    spreadsheetId: 'fixture-file', title: 'Responses', tabs: [{ sheetId: 7, title: 'Form intake', rowCount: 100, columnCount: 20 }],
  })
  const [target, init] = fetch.mock.calls[0] ?? expect.unreachable('Expected a sheet metadata read')
  const url = new URL(target)
  expect(url.origin + url.pathname).toBe('https://sheets.googleapis.com/v4/spreadsheets/fixture-file')
  expect(url.searchParams.get('fields')).toBe('spreadsheetId,properties(title),sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))')
  expect(init).toMatchObject({ method: 'GET', signal, redirect: 'error', headers: { Authorization: 'Bearer fixture-access' } })
})

test.each([
  'http://forms.example.test', 'https://user@forms.example.test', 'https://forms.example.test/other',
])('rejects an invalid installation origin %s', invalidOrigin => {
  const { fetch } = fixture()
  expect(() => createSheetsOAuthClient({ fetch }, { ...credentials, publicOrigin: invalidOrigin })).toThrow('Invalid Google OAuth configuration')
  expect(fetch).not.toHaveBeenCalled()
})
