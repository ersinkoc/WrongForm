import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { verifySdkPublication } from './sdk-publication.ts'
import { writeSdkEvidence } from './sdk-evidence.ts'

const candidate = 'a'.repeat(40)
const runId = 101
const registry = 'https://registry.npmjs.org'
const fixtures = ['schema', 'engine', 'plugin-sdk'].map(name => {
  const bytes = Buffer.from(`archive for ${name}`)
  const packageName = `@wrongform/${name}`
  const metadataUrl = `${registry}/@wrongform%2F${name}/1.0.0`
  const archiveUrl = `${registry}/${packageName}/-/${name}-1.0.0.tgz`
  const metadata = { name: packageName, version: '1.0.0', dist: {
    tarball: archiveUrl, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  } }
  return { name, bytes, metadataUrl, archiveUrl, metadata }
})
let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'wrongform-sdk-publication-'))
  for (const { name, bytes } of fixtures) writeFileSync(join(directory, `wrongform-${name}-1.0.0.tgz`), bytes)
  writeSdkEvidence(directory, candidate, runId)
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

function registryFixture(overrides: ReadonlyMap<string, Response> = new Map()) {
  return vi.fn<typeof fetch>(async url => {
    const key = String(url)
    const override = overrides.get(key)
    if (override) return override
    const version = fixtures.find(fixture => fixture.metadataUrl === key)
    if (version) return Response.json(version.metadata)
    const archive = fixtures.find(fixture => fixture.archiveUrl === key)
    if (archive) return new Response(new Uint8Array(archive.bytes))
    throw new Error('Unexpected registry URL')
  })
}

it('matches every published archive to the candidate and registry integrity', async () => {
  const request = registryFixture()
  const report = await verifySdkPublication(directory, candidate, runId, request)
  expect(report).toMatchObject({ candidate, ciRunId: runId, version: '1.0.0', passed: true,
    packages: fixtures.map(fixture => ({ name: fixture.metadata.name, state: 'passed',
      sha256: createHash('sha256').update(fixture.bytes).digest('hex'), integrity: fixture.metadata.dist.integrity })),
  })
  expect(request).toHaveBeenCalledTimes(6)
  expect(request.mock.calls.every(([, options]) => options?.credentials === 'omit' && options.redirect === 'error')).toBe(true)
})

it('distinguishes a partial release, corrupt bytes and unavailable metadata', async () => {
  const [schema, engine, sdk] = fixtures
  const changed = Buffer.from(engine!.bytes)
  changed[0] = 0xff
  const integrity = `sha512-${createHash('sha512').update(changed).digest('base64')}`
  const request = registryFixture(new Map([
    [schema!.metadataUrl, new Response(null, { status: 404 })],
    [engine!.metadataUrl, Response.json({ ...engine!.metadata, dist: { ...engine!.metadata.dist, integrity } })],
    [engine!.archiveUrl, new Response(new Uint8Array(changed))],
    [sdk!.metadataUrl, new Response(null, { status: 503 })],
  ]))
  const result = await verifySdkPublication(directory, candidate, runId, request)
  expect(result.passed).toBe(false)
  expect(result.packages.map(item => item.state)).toEqual(['missing', 'mismatch', 'unavailable'])
})

it('requires npm integrity and the exact archive URL and version', async () => {
  const [schema, engine, sdk] = fixtures
  const request = registryFixture(new Map([
    [schema!.metadataUrl, Response.json({ ...schema!.metadata, dist: { ...schema!.metadata.dist, tarball: 'https://other.invalid/example.tgz' } })],
    [engine!.metadataUrl, Response.json({ ...engine!.metadata, version: '1.0.1' })],
    [sdk!.metadataUrl, Response.json({ ...sdk!.metadata, dist: { ...sdk!.metadata.dist, integrity: `sha512-${'A'.repeat(86)}==` } })],
  ]))
  const result = await verifySdkPublication(directory, candidate, runId, request)
  expect(result.passed).toBe(false)
  expect(result.packages.map(item => item.state)).toEqual(['mismatch', 'mismatch', 'mismatch'])
  expect(request.mock.calls.map(([url]) => url)).not.toContain(schema!.archiveUrl)
  expect(request.mock.calls.map(([url]) => url)).not.toContain(engine!.archiveUrl)
})

it('rejects invalid candidate evidence before reading the registry', async () => {
  const request = registryFixture()
  await expect(verifySdkPublication(directory, candidate, 102, request)).rejects.toThrow('Candidate SDK archives could not be verified')
  writeFileSync(join(directory, 'wrongform-engine-1.0.0.tgz'), 'changed')
  await expect(verifySdkPublication(directory, candidate, runId, request)).rejects.toThrow('Candidate SDK archives could not be verified')
  expect(request).not.toHaveBeenCalled()
})
