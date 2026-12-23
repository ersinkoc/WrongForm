import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./publish-tested-images.sh', import.meta.url))
const tested = 'sha256:' + 'a'.repeat(64)
const other = 'sha256:' + 'b'.repeat(64)
const digest = 'sha256:' + 'c'.repeat(64)

test.runIf(process.platform === 'linux')('accepts a complete version or commit as the image tag', async () => {
  await Promise.all(['latest', 'v1.0.0', '1.0', '01.0.0'].map(version =>
    expect(exec('bash', [script, 'registry.example/team', version, 'report.json', 'output'])).rejects.toMatchObject({ code: 2 })))
})

test.runIf(process.platform === 'linux')('publishes tested images once and never replaces a different version', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-publish-'))
  const report = join(directory, 'report.json')
  const calls = join(directory, 'calls')
  const state = join(directory, 'published')
  const reads = join(directory, 'reads')
  try {
    await writeFile(report, JSON.stringify({ configurationDigests: { application: tested, renderer: tested } }))
    await writeFile(join(directory, 'docker'), `#!/usr/bin/env bash
      set -eu
      case "$1 $2" in
        "buildx imagetools")
          if [[ "$4" == --format ]]; then
            printf 'read\\n' >> "$FAKE_READS"
            if (( $(wc -l < "$FAKE_READS") <= FAKE_DELAY )); then printf 'ERROR: %s: %s\\n' "$6" "$FAKE_READ_ERROR" >&2; exit 1; fi
            printf '%s\\n' "$FAKE_DIGEST"; exit
          fi
          if [[ -n "$FAKE_ERROR" ]]; then printf '%s\\n' "$FAKE_ERROR" >&2; exit 1; fi
          if [[ -z "$FAKE_EXISTING" ]] && ! grep -qF "$(sed 's/[@:][^/]*$//' <<< "$5")" "$FAKE_STATE" 2>/dev/null; then
            printf 'ERROR: %s: not found\\n' "$5" >&2; exit 1
          fi
          printf '{"config":{"digest":"%s"}}' "\${FAKE_EXISTING:-$FAKE_PUSHED}" ;;
        "image tag") ;;
        "image push") printf '%s\\n' "$3" >> "$FAKE_CALLS"; printf '%s\\n' "$3" >> "$FAKE_STATE" ;;
        *) exit 2 ;;
      esac
    `, { mode: 0o700 })
    const publish = async (overrides: Record<string, string> = {}, version = '0.9.0') => {
      await Promise.all([calls, state, reads].map(path => rm(path, { force: true })))
      return exec('bash', [script, 'registry.example/team', version, report, join(directory, 'output')], {
        env: { ...process.env, PATH: directory + ':' + process.env.PATH, FAKE_CALLS: calls, FAKE_STATE: state,
          FAKE_DIGEST: digest, FAKE_ERROR: '', FAKE_EXISTING: '', FAKE_PUSHED: tested,
          FAKE_READS: reads, FAKE_DELAY: '0', FAKE_READ_ERROR: 'not found', WRONGFORM_PUBLISH_RETRY_SECONDS: '0', ...overrides },
      })
    }

    await expect(publish({ FAKE_EXISTING: other })).rejects.toMatchObject({ stderr: expect.stringContaining('different image') })
    await expect(readFile(calls)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(publish({ FAKE_ERROR: 'unexpected status: 503' })).rejects.toMatchObject({ stderr: expect.stringContaining('Could not determine') })
    await expect(readFile(calls)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(publish({ FAKE_PUSHED: other })).rejects.toMatchObject({ stderr: expect.stringContaining('does not match') })
    await expect(readFile(join(directory, 'output', 'wrongform-application-digest.txt'))).rejects.toMatchObject({ code: 'ENOENT' })

    await publish()
    expect((await readFile(calls, 'utf8')).trim().split('\n'))
      .toEqual(['registry.example/team/wrongform:0.9.0', 'registry.example/team/wrongform-renderer:0.9.0'])
    expect(await readFile(join(directory, 'output', 'wrongform-application-digest.txt'), 'utf8'))
      .toBe(`registry.example/team/wrongform@${digest}\n`)
    expect(await readFile(join(directory, 'output', 'wrongform-renderer-digest.txt'), 'utf8'))
      .toBe(`registry.example/team/wrongform-renderer@${digest}\n`)

    await publish({}, '1.0.0')
    expect((await readFile(calls, 'utf8')).trim().split('\n'))
      .toEqual(['registry.example/team/wrongform:1.0.0', 'registry.example/team/wrongform-renderer:1.0.0'])

    const commit = 'd'.repeat(40)
    await publish({}, commit)
    expect((await readFile(calls, 'utf8')).trim().split('\n'))
      .toEqual(['registry.example/team/wrongform:' + commit, 'registry.example/team/wrongform-renderer:' + commit])
    await expect(publish({}, commit.slice(1))).rejects.toMatchObject({ code: 2 })

    await publish({ FAKE_DELAY: '2' })
    expect((await readFile(reads, 'utf8')).trim().split('\n')).toHaveLength(4)
    await expect(publish({ FAKE_DELAY: '99' })).rejects.toMatchObject({ stderr: expect.stringContaining('not found') })
    expect((await readFile(reads, 'utf8')).trim().split('\n')).toHaveLength(6)
    await expect(publish({ FAKE_DELAY: '99', FAKE_READ_ERROR: 'denied' })).rejects.toMatchObject({ stderr: expect.stringContaining('denied') })
    expect((await readFile(reads, 'utf8')).trim().split('\n')).toHaveLength(1)

    await publish({ FAKE_EXISTING: tested })
    await expect(readFile(calls)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
