import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./rehearse-capacity.sh', import.meta.url))
const workspace = fileURLToPath(new URL('../..', import.meta.url))
const candidate = 'a'.repeat(40)

test.runIf(process.platform === 'linux').each([
  { failure: '', error: '', measured: true },
  { failure: 'volume rm', error: 'Could not remove capacity volume test-volume', measured: true },
  { failure: 'rm -f', error: 'Could not remove capacity container test-container', measured: true },
  { failure: 'start test-container', error: 'simulated Docker failure', measured: false },
])('cleans up the capacity database and accounts for $failure', async ({ failure, error, measured }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-capacity-cli-'))
  const calls = join(directory, 'docker-calls')
  const output = join(directory, 'output')
  const fixture = join(directory, 'fixture.json')
  try {
    await writeFile(fixture, JSON.stringify({
      mode: 'smoke', status: 'measured', headSha: candidate, sourceClean: true,
      organizations: 4, versions: 12, responses: 40_000, measuredFormResponses: 10_000,
      postgres: '19.0', databaseBytes: 98_000_000,
      p95Ms: { first: 5, continuation: 6 },
      samplesMs: { first: Array<number>(20).fill(5), continuation: Array<number>(20).fill(6) },
    }))
    await Promise.all([
      writeFile(join(directory, 'docker'), `#!/usr/bin/env bash
        set -eu
        command="$1 ${'$'}{2:-}"
        printf '%s\\n' "$command" >> "$CAPACITY_TEST_CALLS"
        if [[ "$command" == "$CAPACITY_TEST_FAILURE" ]]; then
          printf 'simulated Docker failure\\n' >&2
          exit 1
        fi
        case "$1" in
          volume)
            if [[ "$2" == create ]]; then echo test-volume
            else test ! -e "$CAPACITY_TEST_OUTPUT/verification.json"
            fi ;;
          create|run) echo test-container ;;
          start|rm) ;;
          inspect) echo healthy ;;
          port) echo 127.0.0.1:12345 ;;
          *) exit 2 ;;
        esac
      `, { mode: 0o700 }),
      writeFile(join(directory, 'git'), `#!/usr/bin/env bash
        case "$*" in
          'rev-parse --show-toplevel') pwd ;;
          'rev-parse HEAD') echo "${candidate}" ;;
          'status --porcelain=v1 --untracked-files=normal') ;;
          *) exit 2 ;;
        esac
      `, { mode: 0o700 }),
      writeFile(join(directory, 'pnpm'), `#!/usr/bin/env bash
        cp -- "$CAPACITY_TEST_FIXTURE" "$WRONGFORM_CAPACITY_REPORT"
      `, { mode: 0o700 }),
    ])
    const run = exec('bash', [script, 'smoke', output], {
      cwd: workspace,
      env: {
        ...process.env, PATH: directory + ':' + process.env.PATH,
        CAPACITY_TEST_CALLS: calls, CAPACITY_TEST_FAILURE: failure, CAPACITY_TEST_FIXTURE: fixture, CAPACITY_TEST_OUTPUT: output,
      },
    })
    const verification = join(output, 'verification.json')
    if (error) {
      await expect(run).rejects.toMatchObject({ stderr: expect.stringContaining(error) })
      await expect(readFile(verification, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    } else {
      await run
      expect(JSON.parse(await readFile(verification, 'utf8'))).toMatchObject({ state: 'partial' })
    }
    const raw = readFile(join(output, 'wrongform-capacity.json'), 'utf8')
    if (measured) expect(await raw).toBe(await readFile(fixture, 'utf8'))
    else await expect(raw).rejects.toMatchObject({ code: 'ENOENT' })
    const commands = (await readFile(calls, 'utf8')).trim().split('\n')
    expect(commands.slice(0, 3)).toEqual(['volume create', 'create --publish', 'start test-container'])
    expect(commands.slice(-2)).toEqual(['rm -f', 'volume rm'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
