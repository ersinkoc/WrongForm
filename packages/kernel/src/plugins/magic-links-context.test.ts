import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { Actor } from '../context/request-context.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

function fixture(trust: 'platform' | 'core', approved: boolean) {
  const manifest = parsePluginManifest({
    id: 'auth-magic-link', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'Auth fixture' }, description: { en: 'Auth fixture' }, entries: {}, integrity: {},
    contributes: ['authProviders'], permissions: ['identity:magic-links', 'notify:send'],
  })
  const registry = createRegistryCatalog(() => new Set())
  const requests = new RequestContextStore()
  const magicLinks = { issue: vi.fn(async () => null), redeem: vi.fn(async () => null) }
  const platformNotify = { send: vi.fn(async () => ({})) }
  const { context } = createServerContext(manifest, registry, new ServiceRegistry(), {
    approvedPermissions: new Set(approved ? manifest.permissions : []), requests, magicLinks, platformNotify,
  })
  function run<T>(tenantId: string | null, actor: Actor | null, callback: () => T) {
    return requests.run({ tenantId, actor, now: new Date(), requestId: 'req_test', locale: 'en',
      permissions: { tenant: new Set(), workspaces: new Map() } }, callback)
  }
  return { context, magicLinks, platformNotify, run }
}

test.each([['platform', true], ['core', false]] as const)('guards magic link and platform delivery facades for %s trust and approval %s', (trust, approved) => {
  const { context } = fixture(trust, approved)
  const denied = expect.objectContaining({ code: 'plugin.permission_denied' })
  expect(() => context.magicLinks).toThrow(denied)
  expect(() => context.notify).toThrow(denied)
  expect(() => context.authProviders?.register({ name: 'magic-link', kind: 'primary',
    magicLink: { async request() {}, async redeem() { return null } } })).toThrow(denied)
})

test('allows issue from the provider worker, redemption and notification only in platform scope', async () => {
  const { context, run, magicLinks, platformNotify } = fixture('core', true)
  const links = context.magicLinks ?? expect.unreachable('Expected the identity facade')
  const notify = context.notify ?? expect.unreachable('Expected the notification facade')
  const email = 'person@example.test'
  const job = { kind: 'plugin', id: 'auth-magic-link' } as const
  const message = { to: email, template: 'magic-link', data: {} }
  await expect(run(null, null, () => links.issue(email))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(run('tnt_fixture', job, () => links.redeem('token', {}))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(run('tnt_fixture', job, () => notify.send(message))).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await run(null, job, () => links.issue(email, 'platform'))
  await run(null, job, () => links.issue(email, 'platform', '/admin/platform/jobs'))
  await run(null, null, () => links.redeem('token', {}))
  await run(null, job, () => notify.send(message))
  expect(magicLinks.issue.mock.calls).toEqual([[email, 'platform'], [email, 'platform', '/admin/platform/jobs']])
  expect(magicLinks.redeem).toHaveBeenCalledExactlyOnceWith('token', {})
  expect(platformNotify.send).toHaveBeenCalledExactlyOnceWith(message)
})
