import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-ios-safari.sh', import.meta.url))

test.each([
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Data Migration Failed', journey: 'success', diagnostics: false, expected: 1 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Finished', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Finished', journey: 'session-failure', diagnostics: true, expected: 9 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Failed to start simulator', replacementExit: '78', journey: 'success', diagnostics: false, expected: 78 },
  { boot: 'Simulator service error', bootExit: '7', journey: 'success', diagnostics: false, expected: 7 },
  { boot: 'Waiting on System App', bootExit: '0', bootTimeout: true, journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Finished', bootExit: '0', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Finished', bootExit: '0', journey: 'session-failure', diagnostics: true, expected: 9 },
  { boot: 'Finished', bootExit: '0', journey: 'form-failure', diagnostics: false, expected: 9 },
])('starts the journey and collects scoped diagnostics ($boot, $replacement, $journey)', async ({ boot, bootExit, bootTimeout, replacement, replacementExit, journey, diagnostics, expected }) => {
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
      if [[ -f "$WF_IOS_INVOCATIONS.$5.booting" ]]; then state=Booted; fi
      touch "$WF_IOS_INVOCATIONS.$5.booting"
      printf '{"devices":{"fixture-runtime":[{"udid":"%s","state":"%s"}]}}\n' "$5" "$state"
    fi ;;
  create)
    if [[ -f "$WF_IOS_INVOCATIONS.created" ]]; then printf '%s\n' 'replacement-device'; else
      touch "$WF_IOS_INVOCATIONS.created"
      printf '%s\n' 'fixture-device'
    fi ;;
  boot)
    if [[ "$3" != replacement-device ]]; then exit 149; fi
    if [[ "$WF_IOS_REPLACEMENT_EXIT" != 0 ]]; then printf '%s\n' "$WF_IOS_REPLACEMENT" >&2; fi
    exit "$WF_IOS_REPLACEMENT_EXIT" ;;
  bootstatus)
    if [[ "$4" == -b ]]; then exit 149; fi
    if [[ "$3" == replacement-device ]]; then printf '\t%s\n' "$WF_IOS_REPLACEMENT"; exit 0; fi
    printf '\t%s\n' "$WF_IOS_STATUS"
    if [[ "$WF_IOS_HANG" == 1 ]]; then /bin/sleep 10; fi
    exit "$WF_IOS_EXIT" ;;
  io) exit 3 ;;
  spawn)
    printf '101 0 com.apple.webinspectord\n222 0 com.apple.other\n' ;;
esac
`, { mode: 0o700 })
    await writeFile(join(directory, 'bash'), `#!/bin/bash
printf 'journey %s %s\n' "$WRONGFORM_NATIVE_IOS_DEVICE" "$*" >> "$WF_IOS_INVOCATIONS"
case "$WF_IOS_JOURNEY" in
  session-failure)
    printf 'WebDriverCommandError: WebDriver POST /session failed: connection timed out\n' >&2
    exit 9 ;;
  form-failure)
    printf 'Opened native Safari 16.0\nError: form field missing\n' >&2
    exit 9 ;;
esac
`, { mode: 0o700 })
    await writeFile(join(directory, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o700 })
    if (bootTimeout) {
      await writeFile(join(directory, 'node'), `#!/bin/bash
[[ "$4" == 480000 ]] || exit 149
exec "$WF_IOS_NODE" "$1" "$2" "$3" 500
`, { mode: 0o700 })
    }
    const report = join(directory, 'report.json')
    const diagnosticsPath = join(directory, 'simulator')
    const result = spawnSync('/bin/bash', [script, report], { encoding: 'utf8', timeout: 5000, env: { ...process.env,
      PATH: `${directory}:${process.env.PATH}`, WF_IOS_INVOCATIONS: invocations,
      WF_IOS_STATUS: boot, WF_IOS_EXIT: bootExit, WF_IOS_REPLACEMENT: replacement ?? '', WF_IOS_JOURNEY: journey,
      WF_IOS_REPLACEMENT_EXIT: replacementExit ?? '0',
      WF_IOS_HANG: bootTimeout ? '1' : '0', WF_IOS_NODE: process.execPath,
      DEVELOPER_DIR: '/Applications/Fixture Xcode.app/Contents/Developer',
      WRONGFORM_NATIVE_IOS_DIAGNOSTICS: diagnosticsPath,
    } })
    const calls = await readFile(invocations, 'utf8')
    expect(result.status).toBe(expected)
    expect(result.stdout).toContain(boot)
    if (bootTimeout) expect(result.stdout).toContain('The iOS 16.0 Simulator boot status exceeded its deadline.')
    expect(calls).toContain('open -a /Applications/Fixture Xcode.app/Contents/Developer/Applications/Simulator.app --args -CurrentDeviceUDID fixture-device\nsimctl list -j devices fixture-device\nsimctl list -j devices fixture-device\nsimctl bootstatus fixture-device\n')
    expect(calls).toContain('simctl shutdown fixture-device\nsimctl delete fixture-device\n')
    expect(calls.match(/^simctl create /gmu)).toHaveLength(replacement ? 2 : 1)
    const journeyDevice = replacement ? 'replacement-device' : 'fixture-device'
    if (replacement) {
      expect(calls).toContain('simctl delete fixture-device\nsimctl create ')
      expect(calls).not.toContain('CurrentDeviceUDID replacement-device')
      if (replacementExit) {
        expect(result.stderr).toContain(replacement)
        expect(calls).toContain('simctl boot replacement-device\nsimctl shutdown replacement-device\n')
      } else {
        expect(result.stdout).toContain(replacement)
        expect(calls).toContain('simctl boot replacement-device\nsimctl list -j devices replacement-device\nsimctl list -j devices replacement-device\nsimctl bootstatus replacement-device\n')
      }
      expect(calls).toContain('simctl shutdown replacement-device\nsimctl delete replacement-device\n')
      expect(calls).not.toContain('simctl launch fixture-device')
    }
    if ((replacement ?? boot) === 'Finished') {
      expect(calls).toContain(`simctl launch ${journeyDevice} com.apple.mobilesafari`)
      expect(calls).toContain(`journey ${journeyDevice} tooling/browser-tests/run-native-safari.sh ${report}`)
    } else {
      expect(calls).not.toContain('simctl launch')
      expect(calls).not.toContain('journey fixture-device')
    }
    if (diagnostics) {
      expect(calls).toContain(`simctl io ${journeyDevice} screenshot ${diagnosticsPath}/screen.png\nsimctl spawn ${journeyDevice} launchctl list\nsimctl shutdown ${journeyDevice}\n`)
      expect(result.stderr).toContain('Could not capture the iOS Simulator screen')
      expect(await readFile(join(diagnosticsPath, 'services.txt'), 'utf8')).toBe('101 0 com.apple.webinspectord\n')
    } else {
      expect(calls).not.toContain('simctl io')
      expect(calls).not.toContain('simctl spawn')
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})
