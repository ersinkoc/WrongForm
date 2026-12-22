import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { discoverNpmPlugins } from './npm-catalog.ts'
import { matchVerifiedProvenance, npmRegistry } from './npm-provenance.ts'

const run = promisify(execFile)
const name = '@example/dashboard-notes'
const version = '1.2.3'
const fallback = { name, version, description: 'Registry description' }

async function fixtureArchive() {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-registry-fixture-'))
  try {
    await mkdir(join(root, 'package/dist'), { recursive: true })
    await writeFile(join(root, 'package/dist/plugin.json'), JSON.stringify({
      id: 'dashboard-notes', version, engine: '>=0.9.0 <2.0.0', displayName: { en: 'Dashboard notes' },
      description: { en: 'Recorded in the archive' }, author: 'Example', license: 'MIT', trust: 'platform',
      contributes: ['dashboardWidgets'], permissions: [], entries: {}, integrity: {},
    }))
    await run('tar', ['-czf', 'fixture.tgz', 'package'], { cwd: root })
    return await readFile(join(root, 'fixture.tgz'))
  } finally { await rm(root, { recursive: true, force: true }) }
}

test('pages npm discovery, verifies package integrity and records the exact attested release', async () => {
  const archive = await fixtureArchive()
  const sha512 = createHash('sha512').update(archive).digest()
  const npmPath = '/archives/dashboard-notes.tgz'
  const requestedPages: string[] = []
  const result = await discoverNpmPlugins({
    async request(input) {
      const url = new URL(String(input))
      expect(url.origin).toBe(new URL(npmRegistry).origin)
      if (url.pathname === '/-/v1/search') {
        expect(url.searchParams.get('text')).toBe('keywords:wrongform-plugin')
        const from = url.searchParams.get('from') ?? ''
        requestedPages.push(from)
        return Response.json({ total: 101, objects: from === '0'
          ? Array.from({ length: 100 }, () => ({ package: fallback }))
          : [{ package: { name: 'stale-plugin', version } }] })
      }
      if (url.pathname === '/stale-plugin/1.2.3') {
        return Response.json({ name: 'stale-plugin', version, keywords: [], dist: {
          tarball: npmRegistry + 'stale.tgz', integrity: 'sha512-' + sha512.toString('base64'),
        } })
      }
      if (url.pathname === npmPath) return new Response(new Uint8Array(archive))
      expect(decodeURIComponent(url.pathname)).toBe('/' + name + '/' + version)
      return Response.json({ ...fallback, keywords: ['wrongform-plugin'], dist: {
        tarball: new URL(npmPath, npmRegistry).href, integrity: 'sha512-' + sha512.toString('base64'),
        attestations: { url: npmRegistry + '-/v1/attestations/example' },
      } })
    },
    async checkCommunity(input) {
      expect(input.version).toBe(version)
      expect(input.digest).toBe(sha512.toString('hex'))
      expect(input.archive).toEqual(archive)
      return 'passed'
    },
    async audit(releases) {
      expect(releases).toEqual([{ name, version, digest: sha512.toString('hex') }])
      return new Set([name + '@' + version])
    },
  })
  expect(requestedPages).toEqual(['0', '100'])
  expect(result).toEqual({ state: 'checked', items: [{ ...fallback, provenance: 'verified', conformance: 'passed', manifest: {
    title: { en: 'Dashboard notes' }, description: { en: 'Recorded in the archive' },
    engine: '>=0.9.0 <2.0.0', contributions: ['dashboardWidgets'], permissions: [],
  } }] })
})

test('keeps eligible releases visible when their archive is invalid and aborts a failed search', async () => {
  const result = await discoverNpmPlugins({
    async request(input) {
      const url = new URL(String(input))
      if (url.pathname === '/-/v1/search') return Response.json({ total: 1, objects: [{ package: fallback }] })
      if (url.pathname.endsWith('.tgz')) return new Response('Unexpected bytes')
      return Response.json({ ...fallback, keywords: ['wrongform-plugin'], dist: {
        tarball: npmRegistry + 'invalid.tgz', integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
      } })
    },
    async audit(releases) {
      expect(releases).toEqual([])
      return new Set()
    },
  })
  expect(result).toEqual({ state: 'partial', items: [{ ...fallback, provenance: 'absent', conformance: 'untested' }] })
  expect(await discoverNpmPlugins({ request: async () => new Response(null, { status: 503 }) })).toEqual({ state: 'unavailable', items: [] })
})

test('matches only signed build provenance for the exact successfully audited release digest', () => {
  const digest = 'bc'.repeat(64)
  const target = { name, version, digest }
  const audit = (predicateType: string, sha512: string, rejected = false) => JSON.stringify({
    invalid: rejected ? [{ name, version }] : [], missing: [],
    verified: [{ name, version, registry: npmRegistry, attestationBundles: [{ bundle: { dsseEnvelope: {
      payload: Buffer.from(JSON.stringify({ predicateType, subject: [{ digest: { sha512 } }] })).toString('base64'),
    } } }] }],
  })
  const build = 'https://slsa.dev/provenance/v1'
  expect([...matchVerifiedProvenance(audit(build, digest), [target])]).toEqual([name + '@' + version])
  expect([...matchVerifiedProvenance(audit(build, 'ab'.repeat(64)), [target])]).toEqual([])
  expect([...matchVerifiedProvenance(audit(build, digest, true), [target])]).toEqual([])
  expect([...matchVerifiedProvenance(audit('https://github.com/npm/attestation/tree/main/specs/publish/v0.1', digest), [target])]).toEqual([])
})
