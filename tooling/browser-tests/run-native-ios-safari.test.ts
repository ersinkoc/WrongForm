import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-ios-safari.sh', import.meta.url))

test.each([
  { initial: true, first: 'present', followup: 'present', downloads: 0, expected: 0 },
  { initial: false, first: 'present', followup: 'fatal', downloads: 1, expected: 0 },
  { initial: false, first: 'timeout', followup: 'present', downloads: 2, expected: 0 },
  { initial: false, first: 'timeout-after-install', followup: 'fatal', downloads: 1, expected: 0 },
  { initial: false, first: 'timeout', followup: 'timeout', downloads: 2, expected: 70 },
  { initial: false, first: 'fatal', followup: 'present', downloads: 1, expected: 69 },
  { initial: false, first: 'timeout', followup: 'absent', downloads: 2, expected: 1 },
])('checks iOS runtime installation ($initial, $first, $followup)', async ({ initial, first, followup, downloads, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-runtime-'))
  const invocations = join(directory, 'downloads')
  const available = join(directory, 'available')
  try {
    await writeFile(invocations, '')
    if (initial) await writeFile(available, '')
    await writeFile(join(directory, 'xcrun'), `#!/bin/bash
test "$*" = 'simctl list -j runtimes' || exit 91
available=false
if [[ -f "$WF_IOS_AVAILABLE" ]]; then available=true; fi
printf '{"runtimes":[{"identifier":"com.apple.CoreSimulator.SimRuntime.iOS-16-0","isAvailable":%s}]}\\n' "$available"
`, { mode: 0o700 })
    await writeFile(join(directory, 'xcodebuild'), `#!/bin/bash
outcome=$WF_IOS_FIRST
if [[ -s "$WF_IOS_INVOCATIONS" ]]; then outcome=$WF_IOS_FOLLOWUP; fi
printf '%s\\n' "$*" >> "$WF_IOS_INVOCATIONS"
case "$outcome" in
  present) touch "$WF_IOS_AVAILABLE" ;;
  timeout*)
    if [[ "$outcome" == timeout-after-install ]]; then touch "$WF_IOS_AVAILABLE"; fi
    printf '%s\\n' 'Download failed. Error Domain=NSURLErrorDomain Code=-1001 "The request timed out."' >&2
    exit 70 ;;
  fatal) printf '%s\\n' 'Unable to import the runtime image.' >&2; exit 69 ;;
esac
exit 0
`, { mode: 0o700 })
    const result = spawnSync('/bin/bash', [script, '--install-runtime'], {
      encoding: 'utf8', timeout: 5000,
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, WF_IOS_INVOCATIONS: invocations,
        WF_IOS_AVAILABLE: available, WF_IOS_FIRST: first, WF_IOS_FOLLOWUP: followup },
    })
    expect(result.status, result.stderr).toBe(expected)
    expect(await readFile(invocations, 'utf8')).toBe('-downloadPlatform iOS -buildVersion 16.0\n'.repeat(downloads))
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test.each([
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Data Migration Failed', journey: 'success', diagnostics: false, expected: 1 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Finished', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Finished', timeoutStage: 'shutdown', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Data Migration Failed', bootExit: '0', timeoutStage: 'deletion', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Finished', journey: 'session-failure', diagnostics: true, expected: 9 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Failed to start simulator', replacementExit: '78', journey: 'success', diagnostics: false, expected: 78 },
  { boot: 'Data Migration Failed', bootExit: '0', replacement: 'Blocked replacement boot', timeoutStage: 'replacement boot', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Simulator service error', bootExit: '7', journey: 'success', diagnostics: false, expected: 7 },
  { boot: 'Waiting on System App', bootExit: '0', timeoutStage: 'boot status', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Finished', bootExit: '0', timeoutStage: 'device state query', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Unconfirmed simulator state', bootExit: '0', stateUnavailable: true, replacement: 'Finished', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Unconfirmed simulator state', bootExit: '0', stateUnavailable: true, replacement: 'Data Migration Failed', journey: 'success', diagnostics: false, expected: 1 },
  { boot: 'Unconfirmed simulator state', bootExit: '0', stateUnavailable: true, timeoutStage: 'deletion', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Finished', bootExit: '0', directBoot: true, journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Finished', bootExit: '0', sequoiaDirect: true, timeoutStage: 'window launch', refuseGroupSignal: true, journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Finished', bootExit: '0', directBoot: true, timeoutStage: 'MobileSafari launch', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Data Migration Failed', bootExit: '0', directBoot: true, replacement: 'Finished', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Finished', bootExit: '0', sequoiaDirect: true, journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Data Migration Failed', bootExit: '0', sequoiaDirect: true, replacement: 'Finished', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Waiting on System App', bootExit: '0', sequoiaDirect: true, timeoutStage: 'boot status', journey: 'success', diagnostics: false, expected: 124 },
  { boot: 'Monitored boot failed', bootExit: '76', directBoot: true, journey: 'success', diagnostics: false, expected: 76 },
  { boot: 'Finished', bootExit: '0', journey: 'success', diagnostics: false, expected: 0 },
  { boot: 'Finished', bootExit: '0', journey: 'session-failure', diagnostics: true, expected: 9 },
  { boot: 'Finished', bootExit: '0', journey: 'form-failure', diagnostics: false, expected: 9 },
])('starts the journey and collects scoped diagnostics ($boot, $timeoutStage, $journey, direct boot $directBoot, Sequoia direct $sequoiaDirect)', async ({ boot, bootExit, directBoot, sequoiaDirect, stateUnavailable, timeoutStage, refuseGroupSignal, replacement, replacementExit, journey, diagnostics, expected }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-ios-boot-'))
  const invocations = join(directory, 'invocations')
  try {
    await writeFile(join(directory, 'open'), `#!/bin/bash
printf 'open %s\n' "$*" >> "$WF_IOS_INVOCATIONS"
if [[ "$WF_IOS_HANG" == 'window launch' ]]; then exec /bin/sleep 10; fi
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
      if [[ "$WF_IOS_HANG" == 'device state query' && "$state" == Booting ]]; then /bin/sleep 10; fi
    fi ;;
  create)
    if [[ -f "$WF_IOS_INVOCATIONS.created" ]]; then printf '%s\n' 'replacement-device'; else
      touch "$WF_IOS_INVOCATIONS.created"
      printf '%s\n' 'fixture-device'
    fi ;;
  boot)
    if [[ "$3" != replacement-device ]]; then exit 149; fi
    if [[ "$WF_IOS_REPLACEMENT_EXIT" != 0 || "$WF_IOS_HANG" == 'replacement boot' ]]; then
      printf '%s\n' "$WF_IOS_REPLACEMENT" >&2
    fi
    if [[ "$WF_IOS_HANG" == 'replacement boot' ]]; then /bin/sleep 10; fi
    exit "$WF_IOS_REPLACEMENT_EXIT" ;;
  bootstatus)
    if [[ "$WRONGFORM_NATIVE_IOS_BOOT_WITH_SIMCTL" == 1 || "$WRONGFORM_NATIVE_IOS_SEQUOIA_DIRECT_BOOT" == 1 ||
          ( "$WF_IOS_UNCONFIRMED" == 1 && "$3" == replacement-device ) ]]; then
      if [[ "$4" != -b ]]; then exit 149; fi
    elif [[ "$4" == -b ]]; then exit 149; fi
    if [[ "$3" == replacement-device ]]; then printf '\t%s\n' "$WF_IOS_REPLACEMENT"; exit 0; fi
    printf '\t%s\n' "$WF_IOS_STATUS"
    if [[ "$WF_IOS_HANG" == 'boot status' ]]; then /bin/sleep 10; fi
    exit "$WF_IOS_EXIT" ;;
  shutdown)
    if [[ "$WF_IOS_HANG" == shutdown && "$3" == fixture-device ]]; then /bin/sleep 10; fi ;;
  launch)
    if [[ "$WF_IOS_HANG" == 'MobileSafari launch' ]]; then /bin/sleep 10; fi ;;
  delete)
    if [[ "$WF_IOS_HANG" == deletion ]]; then /bin/sleep 10; fi ;;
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
    await writeFile(join(directory, 'defaults'), `#!/bin/bash
printf 'defaults %s\n' "$*" >> "$WF_IOS_INVOCATIONS"
`, { mode: 0o700 })
    await writeFile(join(directory, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o700 })
    if (refuseGroupSignal) {
      await writeFile(join(directory, 'refuse-group.mjs'), `
import { ChildProcess } from 'node:child_process'
process.kill = () => { throw Object.assign(new Error('Fixture group signal refusal'), { code: 'EPERM' }) }
const kill = ChildProcess.prototype.kill
ChildProcess.prototype.kill = function (signal) {
  process.stderr.write('Fixture saw a direct child signal.\\n')
  return kill.call(this, signal)
}
`)
    }
    if (timeoutStage || stateUnavailable) {
      await writeFile(join(directory, 'node'), `#!/bin/bash
if [[ "$WF_IOS_UNCONFIRMED" == 1 && "$3" == 'device state query' && "$*" == *'devices fixture-device' ]]; then
  exit 124
fi
if [[ "$3" == "$WF_IOS_HANG" ]]; then
  case "$3:$4" in
    'boot status:480000'|'device state query:10000'|'shutdown:30000'|'deletion:30000'|'replacement boot:60000'|'MobileSafari launch:1080000'|'window launch:30000') ;;
    *) exit 149 ;;
  esac
  mode=$1 input=$2 action=$3
  shift 4
  if [[ -n "$WF_IOS_REFUSE_GROUP" ]]; then
    exec "$WF_IOS_NODE" --import "$WF_IOS_REFUSE_GROUP" "$mode" "$input" "$action" 500 "$@"
  fi
  exec "$WF_IOS_NODE" "$mode" "$input" "$action" 500 "$@"
fi
exec "$WF_IOS_NODE" "$@"
`, { mode: 0o700 })
    }
    const report = join(directory, 'report.json')
    const diagnosticsPath = join(directory, 'simulator')
    const result = spawnSync('/bin/bash', [script, report], { encoding: 'utf8', timeout: 5000, env: { ...process.env,
      PATH: `${directory}:${process.env.PATH}`, WF_IOS_INVOCATIONS: invocations,
      WF_IOS_STATUS: boot, WF_IOS_EXIT: bootExit, WF_IOS_REPLACEMENT: replacement ?? '', WF_IOS_JOURNEY: journey,
      WF_IOS_REPLACEMENT_EXIT: replacementExit ?? '0',
      WF_IOS_UNCONFIRMED: stateUnavailable ? '1' : '0',
      WF_IOS_HANG: timeoutStage ?? '', WF_IOS_NODE: process.execPath,
      WF_IOS_REFUSE_GROUP: refuseGroupSignal ? join(directory, 'refuse-group.mjs') : '',
      WRONGFORM_NATIVE_IOS_BOOT_WITH_SIMCTL: directBoot ? '1' : '0',
      WRONGFORM_NATIVE_IOS_SEQUOIA_DIRECT_BOOT: sequoiaDirect ? '1' : '0',
      DEVELOPER_DIR: '/Applications/Fixture Xcode.app/Contents/Developer',
      WRONGFORM_NATIVE_IOS_DIAGNOSTICS: diagnosticsPath,
    } })
    const calls = await readFile(invocations, 'utf8')
    expect(result.status).toBe(expected)
    if (stateUnavailable) expect(result.stderr).toContain('The iOS 16.0 Simulator did not reach Booted state.')
    else expect(result.stdout).toContain(boot)
    if (timeoutStage) expect(result.stdout + result.stderr).toContain(`The iOS 16.0 Simulator ${timeoutStage} exceeded its deadline.`)
    if (refuseGroupSignal) expect(result.stderr).toContain('Fixture saw a direct child signal.')
    const journeyDevice = replacement ? 'replacement-device' : 'fixture-device'
    const open = 'open -a /Applications/Fixture Xcode.app/Contents/Developer/Applications/Simulator.app --args -CurrentDeviceUDID '
    const ready = 'simctl list -j devices fixture-device\nsimctl list -j devices fixture-device\nsimctl bootstatus fixture-device\n'
    if (stateUnavailable) {
      expect(calls).toContain(open + 'fixture-device\n')
      expect(calls).not.toContain('simctl bootstatus fixture-device')
      expect(calls).not.toMatch(/^simctl boot /mu)
      if (replacement) expect(calls).toContain('simctl bootstatus replacement-device -b\n')
      else expect(calls).not.toContain('replacement-device')
      if (expected === 0) {
        expect(calls).toContain(`simctl bootstatus replacement-device -b\n${open}replacement-device\nsimctl launch replacement-device com.apple.mobilesafari\njourney replacement-device `)
      } else {
        expect(calls).not.toContain(`${open}replacement-device`)
        expect(calls).not.toContain('journey replacement-device')
      }
    } else if (directBoot || sequoiaDirect) {
      expect(calls).toContain('simctl bootstatus fixture-device -b\n')
      expect(calls).not.toContain('simctl list -j devices')
      expect(calls).not.toMatch(/^simctl boot /mu)
      if (timeoutStage === 'window launch') {
        expect(calls).toContain(`simctl bootstatus ${journeyDevice} -b\n${open}${journeyDevice}\n`)
        expect(calls).not.toContain('simctl launch')
      } else if (bootExit === '0' && timeoutStage !== 'boot status') {
        expect(calls).toContain(`simctl bootstatus ${journeyDevice} -b\n${open}${journeyDevice}\nsimctl launch ${journeyDevice} com.apple.mobilesafari\n`)
      } else {
        expect(calls).not.toContain(open)
      }
    } else {
      expect(calls).toContain(open + 'fixture-device\n' + ready)
    }
    expect(calls).toContain('simctl shutdown fixture-device\nsimctl delete fixture-device\n')
    expect(calls.match(/^simctl create /gmu)).toHaveLength(replacement ? 2 : 1)
    expect(calls).toContain('defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false\n')
    expect(calls.indexOf('defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false\n'))
      .toBeLessThan(calls.indexOf('simctl create '))
    if (replacement) {
      expect(calls).toContain('simctl delete fixture-device\nsimctl create ')
      if (replacementExit || timeoutStage === 'replacement boot') {
        expect(result.stderr).toContain(replacement)
        expect(calls).toContain('simctl boot replacement-device\nsimctl shutdown replacement-device\n')
      } else {
        expect(result.stdout).toContain(replacement)
        if (!directBoot && !sequoiaDirect && !stateUnavailable) {
          expect(calls).not.toContain('CurrentDeviceUDID replacement-device')
          expect(calls).toContain('simctl boot replacement-device\nsimctl list -j devices replacement-device\nsimctl list -j devices replacement-device\nsimctl bootstatus replacement-device\n')
        }
      }
      expect(calls).toContain('simctl shutdown replacement-device\nsimctl delete replacement-device\n')
      expect(calls).not.toContain('simctl launch fixture-device')
    }
    if ((replacement ?? boot) === 'Finished') {
      const launch = `simctl launch ${journeyDevice} com.apple.mobilesafari`
      if (timeoutStage === 'window launch') {
        expect(calls).not.toContain(launch)
        expect(calls).not.toContain(`journey ${journeyDevice}`)
      } else if (timeoutStage === 'MobileSafari launch') {
        expect(calls).toContain(launch)
        expect(calls).not.toContain(`journey ${journeyDevice}`)
      } else {
        expect(calls).toContain(`${launch}\njourney ${journeyDevice} tooling/browser-tests/run-native-safari.sh ${report}`)
      }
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
