import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-ios-safari.sh', import.meta.url))

test.each([
  { boot: 'Data Migration Failed', bootExit: '0', expected: 1 },
  { boot: 'Simulator service error', bootExit: '7', expected: 7 },
  { boot: 'Finished', bootExit: '0', expected: 0 },
])('starts the native journey only after successful boot status ($boot)', async ({ boot, bootExit, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-boot-'))
  const invocations = join(directory, 'invocations')
  try {
    await writeFile(join(directory, 'open'), `#!/bin/bash
printf 'open %s\n' "$*" >> "$WF_IOS_INVOCATIONS"
`, { mode: 0o700 })
    await writeFile(join(directory, 'xcrun'), `#!/bin/bash
printf '%s\n' "$*" >> "$WF_IOS_INVOCATIONS"
case "$2" in
  list) printf '%s\n' '{"runtimes":[{"identifier":"com.apple.CoreSimulator.SimRuntime.iOS-16-0","isAvailable":true}]}' ;;
  create) printf '%s\n' 'fixture-device' ;;
  boot) printf '%s\n' 'Unable to boot device in current state: Booted' >&2; exit 149 ;;
  bootstatus) printf '\t%s\n' "$WF_IOS_STATUS"; exit "$WF_IOS_EXIT" ;;
esac
`, { mode: 0o700 })
    await writeFile(join(directory, 'bash'), `#!/bin/bash
printf 'journey %s %s\n' "$WRONGFORM_NATIVE_IOS_DEVICE" "$*" >> "$WF_IOS_INVOCATIONS"
`, { mode: 0o700 })
    const report = join(directory, 'report.json')
    const result = spawnSync('/bin/bash', [script, report], { encoding: 'utf8', env: { ...process.env,
      PATH: `${directory}:${process.env.PATH}`, WF_IOS_INVOCATIONS: invocations,
      WF_IOS_STATUS: boot, WF_IOS_EXIT: bootExit, DEVELOPER_DIR: '/Applications/Fixture Xcode.app/Contents/Developer',
    } })
    const calls = await readFile(invocations, 'utf8')
    expect(result.status).toBe(expected)
    expect(result.stdout).toContain(boot)
    expect(calls).toContain('open -a /Applications/Fixture Xcode.app/Contents/Developer/Applications/Simulator.app --args -CurrentDeviceUDID fixture-device\nsimctl bootstatus fixture-device -b\n')
    expect(calls).toContain('simctl shutdown fixture-device\nsimctl delete fixture-device\n')
    if (expected === 0) {
      expect(calls).toContain('simctl launch fixture-device com.apple.mobilesafari')
      expect(calls).toContain(`journey fixture-device tooling/browser-tests/run-native-safari.sh ${report}`)
    } else {
      expect(calls).not.toContain('simctl launch')
      expect(calls).not.toContain('journey fixture-device')
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})
