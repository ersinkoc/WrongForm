import { expect, test } from 'vitest'
import { parseWrongformConfig } from './schema.js'

const minimum = {
  publicUrl: 'https://forms.example.test',
  database: { url: 'postgresql://example.test/wrongform' },
  masterKey: Buffer.alloc(32, 1).toString('base64'),
  storage: { default: 'local' },
}
const plugin = { id: 'example-plugin', package: '@example/plugin', version: '1.2.3', trust: 'platform' }

test('parses minimum settings with independent defaults', () => {
  const config = parseWrongformConfig(minimum)
  expect(config).toEqual({
    ...minimum, database: { ...minimum.database, poolSize: 10 }, mode: 'all', plugins: [],
    security: { sessionTtlHours: 12, mfaRequiredForPlatformAdmins: true, trustedProxies: [], tenantSmtpRelays: [] },
  })
  config.security.trustedProxies.push('192.0.2.1')
  expect(parseWrongformConfig(minimum).security.trustedProxies).toEqual([])
})

test('retains explicit installation, connection, proxy and runtime settings', () => {
  const explicit = {
    ...minimum, publicUrl: 'http://localhost:8080', mode: 'worker', plugins: [plugin],
    database: { ...minimum.database, platformUrl: 'postgres://example.test/wrongform', poolSize: 3 },
    smtp: { url: 'smtps://mail.example.test:465', from: 'WrongForm <no-reply@example.test>' },
    security: { sessionTtlHours: 8, mfaRequiredForPlatformAdmins: false, trustedProxies: ['192.0.2.1', '192.0.2.0/24', '2001:db8::/64'], tenantSmtpRelays: [] },
    telemetry: { otlpEndpoint: 'https://telemetry.example.test/v1/traces' },
  }
  expect(parseWrongformConfig(explicit)).toEqual(explicit)
  expect(parseWrongformConfig({ ...minimum, security: { sessionTtlHours: 9 } }).security).toEqual({
    sessionTtlHours: 9, mfaRequiredForPlatformAdmins: true, trustedProxies: [], tenantSmtpRelays: [],
  })
})

test.each([
  [{ publicUrl: 'file:///etc/config' }, ['publicUrl']],
  [{ publicUrl: 'wrongform' }, ['publicUrl']],
  [{ database: { url: 'https://example.test/database' } }, ['database', 'url']],
  [{ database: { ...minimum.database, poolSize: 0 } }, ['database', 'poolSize']],
  [{ masterKey: Buffer.alloc(31).toString('base64') }, ['masterKey']],
  [{ masterKey: minimum.masterKey.slice(0, -1) }, ['masterKey']],
  [{ plugins: [plugin, plugin] }, ['plugins']],
  [{ plugins: [{ ...plugin, version: '^1.2.3' }] }, ['plugins', 0, 'version']],
  [{ security: { trustedProxies: ['router.example.test'] } }, ['security', 'trustedProxies', 0]],
  [{ security: { trustedProxies: ['192.0.2.1/33'] } }, ['security', 'trustedProxies', 0]],
  [{ security: { trustedProxies: ['2001:db8::/64/1'] } }, ['security', 'trustedProxies', 0]],
  [{ security: { tenantSmtpRelays: ['smtps://account:fixture@relay.example.test'] } }, ['security', 'tenantSmtpRelays', 0]],
  [{ security: { tenantSmtpRelays: ['https://relay.example.test'] } }, ['security', 'tenantSmtpRelays', 0]],
  [{ storage: { default: ' ' } }, ['storage', 'default']],
  [{ smtp: { url: 'smtp://example.test', from: 'invalid\nvalue' } }, ['smtp', 'from']],
  [{ sms: { channel: 'notify-smtp/email', config: {} } }, ['sms', 'channel']],
  [{ sms: { channel: 'unknown/sms', config: 'fixture-secret' } }, ['sms', 'config']],
  [{ telemetry: { otlpEndpoint: 'not-an-absolute-url' } }, ['telemetry', 'otlpEndpoint']],
  [{ telemetry: { otlpEndpoint: 'https://user:secret@collector.example.test' } }, ['telemetry', 'otlpEndpoint']],
  [{ telemetry: { otlpEndpoint: 'https://collector.example.test/?token=secret' } }, ['telemetry', 'otlpEndpoint']],
  [{ telemetry: { otlpEndpoint: 'https://collector.example.test/#fragment' } }, ['telemetry', 'otlpEndpoint']],
  [{ mode: 'cli' }, ['mode']],
])('rejects invalid settings and names the failing path for %j', (override, path) => {
  expect(() => parseWrongformConfig({ ...minimum, ...override })).toThrow(expect.objectContaining({
    code: 'validation.wrongform_config',
    details: expect.objectContaining({ paths: expect.arrayContaining([path]) }),
  }))
})

test('keeps malformed connection credentials and key material out of thrown errors', () => {
  const password = 'fixture-password-sensitive'
  const key = 'fixture-key-sensitive'
  try {
    parseWrongformConfig({ ...minimum, database: { url: `https://name:${password}@example.test` }, masterKey: key })
    throw new Error('Invalid fixture was accepted')
  } catch (error) {
    expect(error).toMatchObject({ code: 'validation.wrongform_config' })
    expect(JSON.stringify(error)).not.toContain(password)
    expect(JSON.stringify(error)).not.toContain(key)
    expect(error).toHaveProperty('cause', undefined)
  }
})

test('accepts only exact HTTPS origins and routable private addresses for the webhook worker', () => {
  const origin = 'https://receiver.example.test:9443'
  const config = (targets: unknown) => parseWrongformConfig({ ...minimum, security: { webhookPrivateTargets: targets } })
  expect(config([{ origin, ips: ['10.0.0.8', 'fd12:3456:789a::8'] }]).security.webhookPrivateTargets)
    .toEqual([{ origin, ips: ['10.0.0.8', 'fd12:3456:789a::8'] }])
  for (const address of ['127.0.0.1', '::1', 'fe80::8', '169.254.169.254', '100.100.100.200', 'fd00:ec2::254',
    'fd20:ce::254', '192.0.2.1', '::ffff:10.0.0.8', '10.0.0.0/8', '1.1.1.1']) {
    expect(() => config([{ origin, ips: [address] }])).toThrow()
  }
  for (const target of ['http://receiver.example.test', 'https://*.example.test', origin + '/events', origin + '?x=1',
    'https://account:secret@receiver.example.test', origin + '/#']) {
    expect(() => config([{ origin: target, ips: ['10.0.0.8'] }])).toThrow()
  }
  expect(() => config([{ origin, ips: [] }])).toThrow()
  expect(() => config([{ origin, ips: ['10.0.0.8'] }, { origin: 'https://RECEIVER.example.test:9443/', ips: ['10.0.0.9'] }])).toThrow()
})

test('allows an installation to configure only distinct HTTPS confirmation redirect origins', () => {
  const parse = (origins: unknown) => parseWrongformConfig({ ...minimum, security: { confirmationRedirectOrigins: origins } })
  expect(parse(['https://receipts.example.test', 'https://partners.example.test:8443/']).security.confirmationRedirectOrigins)
    .toEqual(['https://receipts.example.test', 'https://partners.example.test:8443/'])
  for (const origin of ['http://receipts.example.test', 'https://*.example.test', 'https://partner.example.test.',
    'https://partner.example.test/thanks', 'https://partner.example.test/?', 'https://partner.example.test/#']) {
    expect(() => parse([origin])).toThrow(expect.objectContaining({ code: 'validation.wrongform_config' }))
  }
  expect(() => parse(['https://receipts.example.test', 'https://RECEIPTS.example.test:443/'])).toThrow()
})
