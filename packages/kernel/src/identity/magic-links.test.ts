import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createIdentityMagicLinks } from './magic-links.js'

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const db: Pick<DatabasePools, 'withPlatform'> = { withPlatform(operation, run) {
    expect(operation).toBe('identity')
    return run({ query })
  } }
  const redeemMagicLink = vi.fn(async () => null)
  return { query, redeemMagicLink, magic: createIdentityMagicLinks(db, { redeemMagicLink }, { publicUrl: 'https://wrongform.test' }) }
}

test.each([
  [undefined, undefined, false],
  ['platform', undefined, true],
  ['organization', '/admin/forms?organization=north#details', false],
  ['platform', '/admin/platform/jobs', true],
] as const)('issues an origin-bound URL and stores the destination (%s, %s)', async (destination, returnTo, platformDestination) => {
  const { query, magic } = fixture()
  query.mockResolvedValueOnce([{ email: 'owner@example.test', locale: 'tr' }]).mockResolvedValueOnce([])
  const link = await magic.issue(' Owner@Example.test ', destination, returnTo)
  expect(link).toMatchObject({ recipient: 'owner@example.test', locale: 'tr' })
  const url = new URL(link?.url ?? expect.unreachable('Expected a login URL'))
  expect(url.origin).toBe('https://wrongform.test')
  expect(url.pathname).toBe('/api/v1/auth/magic-link/review')
  expect(url.search).toBe('')
  expect(url.hash).toMatch(/^#[A-Za-z0-9_-]{43}$/u)
  const token = url.hash.slice(1)
  expect(Buffer.from(token, 'base64url')).toHaveLength(32)
  expect(query.mock.calls[0]?.[1]).toEqual(['owner@example.test', createHash('sha256').update(token).digest('hex'), platformDestination, returnTo ?? null])
  expect(query.mock.calls[0]?.[0]).toContain("interval '10 minutes'")
})

test.each([
  ['organization', 'https://other.example.test/admin/forms'],
  ['organization', '/admin/platform/jobs'],
  ['platform', '/admin/forms'],
  ['organization', '/admin/login'],
  ['organization', '/admin/setup/'],
  ['organization', '/admin/invitations/accept'],
] as const)('requires a return path in the selected area (%s, %s)', async (destination, returnTo) => {
  const { query, magic } = fixture()
  expect(await magic.issue('owner@example.test', destination, returnTo)).toBeNull()
  expect(query).not.toHaveBeenCalled()
})

test('uses the stored setup origin when issuing a link', async () => {
  const { query, magic } = fixture()
  query.mockResolvedValueOnce([{ email: 'owner@example.test', locale: 'tr' }])
    .mockResolvedValueOnce([{ public_url: 'https://installed.example.test' }])
  const result = await magic.issue('owner@example.test')
  expect(new URL(result?.url ?? expect.unreachable('Expected login URL')).origin).toBe('https://installed.example.test')
})

test('rejects malformed inputs, skips unavailable accounts and forwards redemption to the session store', async () => {
  const { query, magic, redeemMagicLink } = fixture()
  expect(await magic.issue('invalid')).toBeNull()
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([])
  expect(await magic.issue('missing@example.test')).toBeNull()
  await magic.redeem('token', { ip: '127.0.0.1', userAgent: null })
  expect(redeemMagicLink).toHaveBeenCalledExactlyOnceWith('token', { ip: '127.0.0.1', userAgent: null })
})
