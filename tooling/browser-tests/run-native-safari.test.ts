import { spawnSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const script = fileURLToPath(new URL('./run-native-safari.sh', import.meta.url))

test.each([
  { trustExit: 0, expected: 72, opensSafari: true },
  { trustExit: 71, expected: 71, opensSafari: false },
])('uses the selected iOS trust store before opening Safari (trust exit $trustExit)', async ({ trustExit, expected, opensSafari }) => {
  const directory = await mkdtemp(join(tmpdir(), 'wf-native-tls-'))
  const invocations = join(directory, 'invocations')
  const certificateFile = join(directory, 'fixture.cer')
  const caddyConfig = join(directory, 'Caddyfile')
  try {
    await writeFile(join(directory, 'node'), `#!/bin/bash
if [[ "$1" == --input-type=module ]]; then printf '%s\n' '6100 6101 6102 6103 6104 6105'; fi
`, { mode: 0o700 })
    for (const command of ['curl', 'mailpit', 'caddy']) {
      await writeFile(join(directory, command), '#!/bin/bash\nexit 0\n', { mode: 0o700 })
    }
    await writeFile(join(directory, 'xcrun'), `#!/bin/bash
printf '%s\n' "$1 $2 $3 $4" >> "$WF_NATIVE_INVOCATIONS"
case "$2" in
  keychain)
    cp "$5" "$WF_NATIVE_CERTIFICATE" && cp "$(dirname "$5")/Caddyfile" "$WF_NATIVE_CADDY_CONFIG" && exit "$WF_NATIVE_TRUST_EXIT" ;;
  openurl) exit 72 ;;
esac
`, { mode: 0o700 })
    const result = spawnSync('/bin/bash', [script, join(directory, 'report.json')], { encoding: 'utf8', env: { ...process.env,
      PATH: `${directory}:${process.env.PATH}`, WRONGFORM_NATIVE_PROOF_DATABASE_FILE: join(directory, 'database-url'),
      WRONGFORM_NATIVE_PROOF_FIREFOX: '', WRONGFORM_NATIVE_IOS_DEVICE: 'fixture-device',
      WF_NATIVE_INVOCATIONS: invocations, WF_NATIVE_CERTIFICATE: certificateFile, WF_NATIVE_CADDY_CONFIG: caddyConfig,
      WF_NATIVE_TRUST_EXIT: String(trustExit),
    } })
    expect(result.status).toBe(expected)
    const calls = (await readFile(invocations, 'utf8')).trim().split('\n')
    expect(calls).toEqual([
      'simctl keychain fixture-device add-root-cert',
      ...(opensSafari ? ['simctl openurl fixture-device http://127.0.0.1:6101/healthz'] : []),
    ])
    const certificate = new X509Certificate(await readFile(certificateFile))
    expect(certificate.ca).toBe(true)
    expect(certificate.checkIP('127.0.0.1')).toBe('127.0.0.1')
    expect(certificate.checkIP('127.0.0.2')).toBeUndefined()
    expect(certificate.keyUsage).toContain('1.3.6.1.5.5.7.3.1')
    expect(await readFile(caddyConfig, 'utf8')).toContain('servers {\n    protocols h1 h2\n  }')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
