import type { StorageDriver } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { afterEach, expect, test, vi } from 'vitest'
import setup from './server.js'

afterEach(() => vi.unstubAllEnvs())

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
  let driver: StorageDriver | undefined
  setup({ storage: { register(definition) {
    driver = definition.create(definition.configSchema.parse({
      bucket: 'private', region: 'us-east-1', endpoint: server.origin, forcePathStyle: true,
    }))
  } } })
  if (!driver) throw new Error('Expected the plugin to register an S3 storage driver')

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
