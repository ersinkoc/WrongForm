import type { StorageDriver } from '@wrongform/plugin-sdk'
import { createLocalHttpFixture } from '@wrongform/testing'
import { expect, test } from 'vitest'
import setup from './server.js'

test.each([
  ['account key', 'DefaultEndpointsProtocol=http;AccountKey=Zml4dHVyZQ=='],
  ['SAS', 'SharedAccessSignature=sv=2025-01-05&sig=fixture'],
])('uses the configured Azure endpoint for %s connections', async (_, credentials) => {
  const requests: string[] = []
  let transientFailure = true
  await using server = await createLocalHttpFixture((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    requests.push(pathname)
    if (pathname.endsWith('/redirect')) {
      response.writeHead(307, { Location: '/fixture/private/regular' }).end()
      return
    }
    if (pathname.endsWith('/retry') && transientFailure) {
      transientFailure = false
      response.writeHead(503).end()
      return
    }
    response.writeHead(200, { 'Content-Length': '7', ETag: '"fixture"' }).end(request.method === 'GET' ? 'fixture' : undefined)
  })
  const connectionString = `AccountName=fixture;BlobEndpoint=${server.origin}/fixture;${credentials}`
  let driver: StorageDriver | undefined
  setup({ storage: { register(definition) {
    driver = definition.create(definition.configSchema.parse({ container: 'private', connectionString }))
  } } })
  if (!driver) throw new Error('Expected the plugin to register an Azure storage driver')

  await expect(driver.head('regular')).resolves.toEqual({ size: 7 })
  expect(await new Response(await driver.get('regular')).text()).toBe('fixture')
  await expect(driver.head('redirect')).rejects.toMatchObject({ statusCode: 307 })
  await expect(driver.head('retry')).resolves.toEqual({ size: 7 })
  expect(requests).toEqual([
    '/fixture/private/regular', '/fixture/private/regular', '/fixture/private/redirect', '/fixture/private/retry', '/fixture/private/retry',
  ])
})
