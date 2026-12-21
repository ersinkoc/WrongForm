import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./ios-session-retryable.sh', import.meta.url))

const attachFailure = 'WebDriverCommandError: WebDriver POST /session failed: Could not create a session: The session timed out while connecting to a Safari instance. The following asynchronous operation timed out: Finding or launching a compatible remote Safari and waiting for its RWIApplication to appear.'

test.each([
  { name: 'retries when the driver never reached the simulator Safari', log: [attachFailure], expected: 0 },
  { name: 'does not retry after the driver opened the simulator Safari', log: ['Opened native Safari 16.0', attachFailure], expected: 1 },
  { name: 'does not retry a form failure', log: ['Opened native Safari 16.0', 'Error: form field missing'], expected: 1 },
  { name: 'does not retry an unrelated failure', log: ['Error: The iOS 16.0 Simulator did not reach Booted state.'], expected: 1 },
  { name: 'does not retry an empty log', log: [], expected: 1 },
])('decides whether the iPhone journey may run again ($name)', async ({ log, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-retryable-'))
  try {
    const path = join(directory, 'journey.log')
    await writeFile(path, log.join('\n'))
    const result = spawnSync('/bin/bash', [script, path], { encoding: 'utf8', timeout: 5000 })
    expect(result.status).toBe(expected)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('does not retry when the journey log is missing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-retryable-'))
  try {
    const result = spawnSync('/bin/bash', [script, join(directory, 'absent.log')], { encoding: 'utf8', timeout: 5000 })
    expect(result.status).toBe(1)
  } finally { await rm(directory, { recursive: true, force: true }) }
})
