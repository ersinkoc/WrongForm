import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { ConformanceStatus } from '../src/catalog.ts'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../../../', import.meta.url))
const image = 'node:26.13.1-bookworm-slim'

export type CommunityCheck = (input: { readonly archive: Uint8Array; readonly version: string; readonly digest: string }) => Promise<ConformanceStatus>

export function communityRunnerArgs(name: string, checker: string, archive: string, version: string, digest: string): string[] {
  return [
    'run', '--rm', '--name', name, '--pull=never', '--interactive', '--network=none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=384m', '--memory-swap=384m',
    '--cpus=1', '--pids-limit=64', '--log-driver=none', '--workdir=/checker',
    '--mount', `type=bind,src=${checker},dst=/checker,readonly`,
    '--mount', `type=bind,src=${archive},dst=/input.tgz,readonly`,
    '--tmpfs', '/checker/work:rw,nosuid,nodev,noexec,size=64m,mode=1777',
    image, 'node', 'scripts/community-worker.ts', version, digest,
  ]
}

export function createCommunityChecker(enabled: boolean, requireRunner = false): { readonly check: CommunityCheck; close(): Promise<void> } {
  let temporary: string | undefined
  let checker: Promise<string | undefined> | undefined
  async function prepare() {
    try {
      await run('docker', ['image', 'inspect', image], { timeout: 10_000 })
      temporary = await mkdtemp(join(tmpdir(), 'wrongform-community-'))
      const target = join(temporary, 'checker')
      await run('pnpm', ['--filter', '@wrongform/plugins-site', 'deploy', target, '--prefer-offline', '--frozen-lockfile', '--ignore-scripts'], {
        cwd: root, timeout: 90_000, maxBuffer: 128 * 1024,
      })
      await chmod(target, 0o755)
      await mkdir(join(target, 'work'))
      return target
    } catch (error) {
      if (requireRunner) {
        const output = typeof error === 'object' && error !== null && 'stdout' in error ? String(error.stdout) : ''
        throw new Error(`Could not prepare the community checker. ${output}`, { cause: error })
      }
      return undefined
    }
  }

  return {
    async check({ archive, version, digest }) {
      if (!enabled) return 'untested'
      checker ??= prepare()
      const target = await checker
      if (!target || !temporary) return 'untested'
      const receipt = randomUUID()
      const name = 'wrongform-community-' + receipt
      const input = join(temporary, receipt + '.tgz')
      await writeFile(input, archive, { mode: 0o644 })
      try {
        const executed = run('docker', communityRunnerArgs(name, target, input, version, digest), { timeout: 40_000, maxBuffer: 256 * 1024 })
        executed.child.stdin?.on('error', () => {})
        executed.child.stdin?.end(receipt)
        const { stdout } = await executed
        return stdout.split(/\r?\n/u).includes('wrongform-conformance:' + receipt) ? 'passed' : 'failed'
      } catch (error) {
        const status = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
        if (status === 125 || status === 126 || status === 127 || status === 'ENOENT') {
          if (requireRunner) throw new Error(`Could not start the community checker container (${status}).`, { cause: error })
          return 'untested'
        }
        return 'failed'
      } finally {
        await run('docker', ['container', 'rm', '--force', name], { timeout: 8_000 }).catch(() => undefined)
        await rm(input, { force: true })
      }
    },
    async close() {
      await checker?.catch(() => undefined)
      if (temporary) await rm(temporary, { recursive: true, force: true })
    },
  }
}
