import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { communityRunnerArgs, createCommunityChecker } from './community-check.ts'

const run = promisify(execFile)

test('allows an isolated checker to read only its deployment and archive mounts', () => {
  const args = communityRunnerArgs('fixture', '/tmp/checker', '/tmp/input.tgz', '1.2.3', 'fixture')
  expect(args).toEqual(expect.arrayContaining([
    '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=1000:1000',
    '--memory=384m', '--pids-limit=64', '--pull=never',
    'type=bind,src=/tmp/checker,dst=/checker,readonly', 'type=bind,src=/tmp/input.tgz,dst=/input.tgz,readonly',
  ]))
  expect(args.filter(arg => arg.startsWith('type=bind,'))).toHaveLength(2)
})

test.runIf(process.env.WRONGFORM_COMMUNITY_INTEGRATION === '1')('checks a real bundle in Docker and rejects an early successful exit', async () => {
  const verifier = createCommunityChecker(true, true)
  const root = await mkdtemp(join(tmpdir(), 'wrongform-community-case-'))
  const example = fileURLToPath(new URL('../../../plugins/examples/dashboard-widget/dist/', import.meta.url))
  const dist = join(root, 'package/dist')
  async function check() {
    await run('tar', ['-czf', 'fixture.tgz', 'package'], { cwd: root })
    const archive = await readFile(join(root, 'fixture.tgz'))
    return verifier.check({ archive, digest: createHash('sha512').update(archive).digest('hex'), version: '0.1.0' })
  }
  try {
    await mkdir(dist, { recursive: true })
    await cp(example, dist, { recursive: true })
    expect(await check()).toBe('passed')

    const fixture = `
      import assert from 'node:assert/strict'
      import { readdirSync, writeFileSync } from 'node:fs'
      import { networkInterfaces } from 'node:os'
      assert.notEqual(process.getuid(), 0)
      assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
      assert.throws(() => writeFileSync('/checker/package.json', '{}'))
      assert.equal(readdirSync('/checker').includes('.git'), false)
      export default () => {}
    `
    const manifestFile = join(dist, 'plugin.json')
    const manifest: unknown = JSON.parse(await readFile(manifestFile, 'utf8'))
    const replaceServer = async (server: string) => {
      const digest = 'sha256-' + createHash('sha256').update(server).digest('base64')
      if (typeof manifest !== 'object' || manifest === null || !('integrity' in manifest)) throw new Error('Missing fixture manifest')
      await writeFile(manifestFile, JSON.stringify({
        ...manifest, integrity: { ...Object.assign({}, manifest.integrity), server: digest },
      }))
      await writeFile(join(dist, 'server.js'), server)
    }
    await replaceServer(fixture)
    expect(await check()).toBe('passed')
    await replaceServer('process.exit(0)\n' + fixture)
    expect(await check()).toBe('failed')

    const configured = fileURLToPath(new URL('../../../plugins/ai-ollama/dist/', import.meta.url))
    await cp(configured, dist, { recursive: true })
    expect(await check()).toBe('passed')
    const withConfig: unknown = JSON.parse(await readFile(manifestFile, 'utf8'))
    if (typeof withConfig !== 'object' || withConfig === null || !('config' in withConfig)) throw new Error('Missing fixture configuration')
    await writeFile(manifestFile, JSON.stringify({ ...withConfig, config: { type: 'number' } }))
    expect(await check()).toBe('failed')
  } finally {
    await verifier.close()
    await rm(root, { recursive: true, force: true })
  }
}, 120_000)
