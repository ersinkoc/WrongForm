import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-ios-journey.sh', import.meta.url))
const helper = fileURLToPath(new URL('./ios-session-retryable.sh', import.meta.url))

const attachFailure = 'WebDriverCommandError: WebDriver POST /session failed: Could not create a session: The session timed out while connecting to a Safari instance. The following asynchronous operation timed out: Finding or launching a compatible remote Safari and waiting for its RWIApplication to appear.'

async function runJourney(mode: 'attach-then-success' | 'attach-then-attach' | 'post-session' | 'success') {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-journey-'))
  const invocations = join(directory, 'invocations')
  const work = join(directory, 'work')
  try {
    await writeFile(join(directory, 'bash'), `#!/bin/bash
printf 'bash %s\\n' "$*" >> "$WF_JOURNEY_INVOCATIONS"
case "$1" in
  *run-native-ios-safari.sh)
    count=$(grep -c 'run-native-ios-safari.sh' "$WF_JOURNEY_INVOCATIONS")
    case "$WF_JOURNEY_MODE" in
      attach-then-success)
        if [[ "$count" == 1 ]]; then
          printf '%s\\n' '${attachFailure}'
          exit 9
        fi
        printf '%s\\n' 'Opened native Safari 16.0'
        exit 0 ;;
      attach-then-attach)
        printf '%s\\n' '${attachFailure}'
        exit 9 ;;
      post-session)
        printf '%s\\n' 'Opened native Safari 16.0'
        printf '%s\\n' 'Error: form field missing'
        exit 9 ;;
      success)
        printf '%s\\n' 'Opened native Safari 16.0'
        exit 0 ;;
    esac ;;
  *ios-session-retryable.sh)
    exec /bin/bash "$WF_JOURNEY_HELPER" "$2" ;;
esac
exit 0
`, { mode: 0o700 })
    const result = spawnSync('/bin/bash', [script, join(directory, 'report.json'), work], {
      encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`,
        WF_JOURNEY_INVOCATIONS: invocations, WF_JOURNEY_MODE: mode, WF_JOURNEY_HELPER: helper },
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
    })
    return { result, calls: await readFile(invocations, 'utf8'), work, directory }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}

test('retries the journey once on a fresh device when the driver never attached', async () => {
  const { result, calls, work, directory } = await runJourney('attach-then-success')
  try {
    expect(result.status, result.stderr).toBe(0)
    expect(calls.match(/run-native-ios-safari\.sh/gmu)).toHaveLength(2)
    expect(result.stdout).toContain('Retrying the journey on a fresh Simulator device.')
    expect(result.stdout).toContain(`journey_log=${join(work, 'journey-2.log')}`)
    expect(result.stdout).toContain(`journey_diagnostics=${join(work, 'simulator-2')}`)
    expect(await readFile(join(work, 'journey-1.log'), 'utf8')).toContain('waiting for its RWIApplication to appear')
    expect(await readFile(join(work, 'journey-2.log'), 'utf8')).toContain('Opened native Safari 16.0')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('fails after a second attempt that never attached and keeps both attempts', async () => {
  const { result, calls, work, directory } = await runJourney('attach-then-attach')
  try {
    expect(result.status).toBe(9)
    expect(calls.match(/run-native-ios-safari\.sh/gmu)).toHaveLength(2)
    expect(result.stdout).toContain(`journey_log=${join(work, 'journey-2.log')}`)
    expect(await readFile(join(work, 'journey-1.log'), 'utf8')).toContain('waiting for its RWIApplication to appear')
    expect(await readFile(join(work, 'journey-2.log'), 'utf8')).toContain('waiting for its RWIApplication to appear')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('does not retry a failure that happened after the driver opened Safari', async () => {
  const { result, calls, directory } = await runJourney('post-session')
  try {
    expect(result.status).toBe(9)
    expect(calls.match(/run-native-ios-safari\.sh/gmu)).toHaveLength(1)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('runs the journey once when it succeeds', async () => {
  const { result, calls, work, directory } = await runJourney('success')
  try {
    expect(result.status, result.stderr).toBe(0)
    expect(calls.match(/run-native-ios-safari\.sh/gmu)).toHaveLength(1)
    expect(result.stdout).toContain(`journey_log=${join(work, 'journey-1.log')}`)
  } finally { await rm(directory, { recursive: true, force: true }) }
})
