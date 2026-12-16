import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-ios-safari.sh', import.meta.url))

test.each([
  { boot: 'Data Migration Failed', bootExit: '0', journey: 'success', diagnostics: false, expected: 1 },
  { boot: 'Simulator service error', bootExit: '7', journey: 'success', diagnostics: false, expected: 7 },
  { boot: 'Finished', bootExit: '0', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Finished', bootExit: '0', journey: 'session-failure', diagnostics: true, expected: 9 },
  { boot: 'Finished', bootExit: '0', journey: 'form-failure', diagnostics: false, expected: 9 },
])('starts the journey and collects scoped diagnostics ($boot, $journey)', async ({ boot, bootExit, journey, diagnostics, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-boot-'))
  const invocations = join(directory, 'invocations')
  try {
    await writeFile(join(directory, 'open'), `#!/bin/bash
printf 'open %s\n' "$*" >> "$WF_IOS_INVOCATIONS"
`, { mode: 0o700 })
    await writeFile(join(directory, 'xcrun'), `#!/bin/bash
printf '%s\n' "$*" >> "$WF_IOS_INVOCATIONS"
case "$2" in
  list)
    if [[ "$4" == runtimes ]]; then
      printf '%s\n' '{"runtimes":[{"identifier":"com.apple.CoreSimulator.SimRuntime.iOS-16-0","isAvailable":true}]}'
    else
      state=Booting
      if [[ -f "$WF_IOS_INVOCATIONS.booting" ]]; then state=Booted; fi
      touch "$WF_IOS_INVOCATIONS.booting"
      printf '{"devices":{"fixture-runtime":[{"udid":"fixture-device","state":"%s"}]}}\n' "$state"
    fi ;;
  create) printf '%s\n' 'fixture-device' ;;
  boot) printf '%s\n' 'Unable to boot device in current state: Booted' >&2; exit 149 ;;
  bootstatus)
    if [[ "$4" == -b ]]; then exit 149; fi
    printf '\t%s\n' "$WF_IOS_STATUS"; exit "$WF_IOS_EXIT" ;;
  io) exit 3 ;;
  spawn)
    printf '101 0 com.apple.webinspectord\n222 0 com.apple.other\n' ;;
esac
`, { mode: 0o700 })
    await writeFile(join(directory, 'bash'), `#!/bin/bash
printf 'journey %s %s\n' "$WRONGFORM_NATIVE_IOS_DEVICE" "$*" >> "$WF_IOS_INVOCATIONS"
case "$WF_IOS_JOURNEY" in
  session-failure)
    printf 'Error: WebDriver POST /session failed: connection timed out\n' >&2
    exit 9 ;;
  form-failure)
    printf 'Opened native Safari 16.0\nError: form field missing\n' >&2
    exit 9 ;;
esac
`, { mode: 0o700 })
    await writeFile(join(directory, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o700 })
    const report = join(directory, 'report.json')
    const diagnosticsPath = join(directory, 'simulator')
    const result = spawnSync('/bin/bash', [script, report], { encoding: 'utf8', env: { ...process.env,
      PATH: `${directory}:${process.env.PATH}`, WF_IOS_INVOCATIONS: invocations,
      WF_IOS_STATUS: boot, WF_IOS_EXIT: bootExit, WF_IOS_JOURNEY: journey,
      DEVELOPER_DIR: '/Applications/Fixture Xcode.app/Contents/Developer',
      WRONGFORM_NATIVE_IOS_DIAGNOSTICS: diagnosticsPath,
    } })
    const calls = await readFile(invocations, 'utf8')
    expect(result.status).toBe(expected)
    expect(result.stdout).toContain(boot)
    expect(calls).toContain('open -a /Applications/Fixture Xcode.app/Contents/Developer/Applications/Simulator.app --args -CurrentDeviceUDID fixture-device\nsimctl list -j devices fixture-device\nsimctl list -j devices fixture-device\nsimctl bootstatus fixture-device\n')
    expect(calls).toContain('simctl shutdown fixture-device\nsimctl delete fixture-device\n')
    if (boot === 'Finished') {
      expect(calls).toContain('simctl launch fixture-device com.apple.mobilesafari')
      expect(calls).toContain(`journey fixture-device tooling/browser-tests/run-native-safari.sh ${report}`)
    } else {
      expect(calls).not.toContain('simctl launch')
      expect(calls).not.toContain('journey fixture-device')
    }
    if (diagnostics) {
      expect(calls).toContain(`simctl io fixture-device screenshot ${diagnosticsPath}/screen.png\nsimctl spawn fixture-device launchctl list\nsimctl shutdown fixture-device\n`)
      expect(result.stderr).toContain('Could not capture the iOS Simulator screen')
      expect(await readFile(join(diagnosticsPath, 'services.txt'), 'utf8')).toBe('101 0 com.apple.webinspectord\n')
    } else {
      expect(calls).not.toContain('simctl io')
      expect(calls).not.toContain('simctl spawn')
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})
