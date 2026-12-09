import type { StorageDriver } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { afterEach, expect, test, vi } from 'vitest'
import setup from './server.js'

afterEach(() => vi.unstubAllEnvs())

function createFixtureDriver(endpoint: string): StorageDriver {
  let driver: StorageDriver | undefined
  setup({ storage: { register(definition) {
    driver = definition.create(definition.configSchema.parse({
      bucket: 'private', region: 'us-east-1', endpoint, forcePathStyle: true,
    }))
  } } })
  if (!driver) throw new Error('Expected the plugin to register an S3 storage driver')
  return driver
}

function isolateRemoteCredentials(): void {
  const emptyProfile = new URL(`./absent-aws-profile-${crypto.randomUUID()}`, import.meta.url).pathname
  vi.stubEnv('AWS_CONFIG_FILE', emptyProfile)
  vi.stubEnv('AWS_SHARED_CREDENTIALS_FILE', emptyProfile)
  vi.stubEnv('AWS_PROFILE', undefined)
  vi.stubEnv('AWS_ACCESS_KEY_ID', undefined)
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', undefined)
  vi.stubEnv('AWS_SESSION_TOKEN', undefined)
  vi.stubEnv('AWS_WEB_IDENTITY_TOKEN_FILE', undefined)
  vi.stubEnv('AWS_ROLE_ARN', undefined)
  vi.stubEnv('AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', undefined)
  vi.stubEnv('AWS_CONTAINER_CREDENTIALS_FULL_URI', undefined)
  vi.stubEnv('AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE', undefined)
  vi.stubEnv('AWS_CONTAINER_AUTHORIZATION_TOKEN', undefined)
}

test('keeps S3 reads at the configured endpoint and region', async () => {
  vi.stubEnv('AWS_PROFILE', undefined)
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'fixture')
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'fixture')
  vi.stubEnv('AWS_SESSION_TOKEN', undefined)
  vi.stubEnv('AWS_CREDENTIAL_EXPIRATION', undefined)
  vi.stubEnv('AWS_MAX_ATTEMPTS', '2')
  vi.stubEnv('AWS_RETRY_MODE', 'standard')

  const requests: { method: string | undefined; pathname: string; authorization: string | undefined }[] = []
  let transientFailure = true
  await using server = await createLocalHttpFixture((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    requests.push({ method: request.method, pathname, authorization: request.headers.authorization })
    if (pathname.endsWith('/wrong-region')) {
      response.writeHead(301, { 'x-amz-bucket-region': 'us-west-2', Location: '/private/regular' }).end()
      return
    }
    if (pathname.endsWith('/temporary')) {
      response.writeHead(307, { Location: '/private/regular' }).end()
      return
    }
    if (pathname.endsWith('/retry') && transientFailure) {
      transientFailure = false
      response.writeHead(503).end()
      return
    }
    response.writeHead(200, { 'Content-Length': '7', ETag: '"fixture"' }).end(request.method === 'GET' ? 'fixture' : undefined)
  })
  const driver = createFixtureDriver(server.origin)

  await expect(driver.head('regular')).resolves.toEqual({ size: 7 })
  expect(await new Response(await driver.get('regular')).text()).toBe('fixture')
  await expect(driver.head('wrong-region')).rejects.toMatchObject({ $metadata: { httpStatusCode: 301 } })
  await expect(driver.get('temporary')).rejects.toMatchObject({ $metadata: { httpStatusCode: 307 } })
  await expect(driver.head('retry')).resolves.toEqual({ size: 7 })
  expect(requests.map(({ method, pathname }) => [method, pathname])).toEqual([
    ['HEAD', '/private/regular'], ['GET', '/private/regular'], ['HEAD', '/private/wrong-region'], ['GET', '/private/temporary'],
    ['HEAD', '/private/retry'], ['HEAD', '/private/retry'],
  ])
  for (const { authorization } of requests) expect(authorization).toMatch(/Credential=fixture\/\d{8}\/us-east-1\/s3\/aws4_request/u)
})

test('retries the configured AWS container credential URL after a redirect response', async () => {
  isolateRemoteCredentials()
  vi.stubEnv('AWS_EC2_METADATA_DISABLED', 'true')
  vi.stubEnv('AWS_CONTAINER_AUTHORIZATION_TOKEN', 'fixture-credential-service-token')

  const credentialRequests: (string | undefined)[] = []
  const paths: string[] = []
  const storageRequests: { authorization: string | undefined; sessionToken: string | string[] | undefined }[] = []
  await using server = await createLocalHttpFixture((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    paths.push(pathname)
    if (pathname === '/credentials') {
      credentialRequests.push(request.headers.authorization)
      if (credentialRequests.length === 1) {
        response.writeHead(307, { Location: '/replacement-credentials' }).end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        AccessKeyId: 'fixture-role', SecretAccessKey: 'fixture-secret', Token: 'fixture-session',
        Expiration: new Date(Date.now() + 3_600_000).toISOString(),
      }))
      return
    }
    if (pathname !== '/private/regular') {
      response.writeHead(404).end()
      return
    }
    storageRequests.push({ authorization: request.headers.authorization, sessionToken: request.headers['x-amz-security-token'] })
    response.writeHead(200, { 'Content-Length': '7' }).end()
  })
  vi.stubEnv('AWS_CONTAINER_CREDENTIALS_FULL_URI', `${server.origin}/credentials`)

  await expect(createFixtureDriver(server.origin).head('regular')).resolves.toEqual({ size: 7 })
  expect(paths).toEqual(['/credentials', '/credentials', '/private/regular'])
  expect(credentialRequests).toEqual(['fixture-credential-service-token', 'fixture-credential-service-token'])
  expect(storageRequests).toEqual([{
    authorization: expect.stringMatching(/Credential=fixture-role\/\d{8}\/us-east-1\/s3\/aws4_request/u),
    sessionToken: 'fixture-session',
  }])
}, 10_000)

test('keeps the EC2 metadata token request at its configured IMDSv2 endpoint', async () => {
  isolateRemoteCredentials()
  vi.stubEnv('AWS_EC2_METADATA_DISABLED', undefined)
  vi.stubEnv('AWS_EC2_METADATA_V1_DISABLED', 'true')

  const tokenPath = '/latest/api/token'
  const profilePath = '/latest/meta-data/iam/security-credentials/'
  const requests: string[] = []
  let redirectToken = true
  await using server = await createLocalHttpFixture((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    requests.push(`${request.method} ${pathname}`)
    if (pathname === tokenPath && request.method === 'PUT') {
      if (redirectToken) {
        response.writeHead(307, { Location: '/replacement-token' }).end()
        return
      }
      response.end('fixture-imds-token')
      return
    }
    if (request.headers['x-aws-ec2-metadata-token'] === 'fixture-imds-token') {
      if (pathname === profilePath) {
        response.end('fixture-role')
        return
      }
      if (pathname === `${profilePath}fixture-role`) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          AccessKeyId: 'fixture-role', SecretAccessKey: 'fixture-secret', Token: 'fixture-session',
          Expiration: new Date(Date.now() + 3_600_000).toISOString(),
        }))
        return
      }
    }
    if (pathname === '/private/regular' && request.headers['x-amz-security-token'] === 'fixture-session') {
      response.writeHead(200, { 'Content-Length': '7' }).end()
      return
    }
    response.writeHead(404).end()
  })
  vi.stubEnv('AWS_EC2_METADATA_SERVICE_ENDPOINT', server.origin)

  await expect(createFixtureDriver(server.origin).head('regular')).rejects.toMatchObject({ name: 'CredentialsProviderError' })
  expect(requests).toEqual([`PUT ${tokenPath}`])

  redirectToken = false
  await expect(createFixtureDriver(server.origin).head('regular')).resolves.toEqual({ size: 7 })
  expect(requests).toEqual([
    `PUT ${tokenPath}`, `PUT ${tokenPath}`, `GET ${profilePath}`, `GET ${profilePath}fixture-role`, 'HEAD /private/regular',
  ])
})
