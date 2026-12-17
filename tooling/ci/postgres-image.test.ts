import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./postgres-image.sh', import.meta.url))

test.runIf(process.platform === 'linux')('shares the saved PostgreSQL archive and checks its checksum before Docker loads it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-postgres-image-'))
  try {
    const calls = join(directory, 'docker-calls')
    const docker = join(directory, 'docker')
    const archive = join(directory, 'image.tar.gz')
    await writeFile(docker, `#!/usr/bin/env bash
      set -euo pipefail
      printf '%s\\n' "$*" >> "$WRONGFORM_TEST_DOCKER_CALLS"
      case "$1 ${'$'}{2:-}" in
        'compose -f') echo '{"services":{"postgres":{"image":"postgres:19-alpine"}}}' ;;
        'pull --platform') ;;
        'image save') printf 'synthetic image content' ;;
        'image load') echo 'Loaded image: postgres:19-alpine' ;;
        'image inspect') printf '%s\\n' "$WRONGFORM_TEST_IMAGE_PLATFORM" ;;
        *) exit 2 ;;
      esac
    `)
    await chmod(docker, 0o700)

    function run(mode: 'save' | 'load', sha256?: string, platform = 'linux/amd64') {
      return exec('bash', [script, mode, archive, ...(sha256 ? [sha256] : [])], {
        env: {
          ...process.env, PATH: directory + ':' + process.env.PATH,
          WRONGFORM_TEST_DOCKER_CALLS: calls, WRONGFORM_TEST_IMAGE_PLATFORM: platform,
        },
      })
    }

    const { stdout } = await run('save')
    const sha256 = stdout.trim()
    expect(sha256).toMatch(/^[a-f0-9]{64}$/u)
    expect((await run('load', sha256)).stdout.trim()).toBe(sha256)
    const observed = (await readFile(calls, 'utf8')).split('\n')
    expect(observed.filter(line => line.startsWith('pull '))).toEqual(['pull --platform linux/amd64 postgres:19-alpine'])
    expect(observed).toContain('image load --platform linux/amd64 --input ' + archive)

    await expect(run('load', sha256, 'linux/arm64')).rejects.toMatchObject({ stderr: expect.stringContaining('Expected linux/amd64') })
    await writeFile(calls, '')
    await writeFile(archive, 'corrupted archive')
    await expect(run('load', sha256)).rejects.toMatchObject({ stderr: expect.stringContaining('checksum does not match') })
    expect(await readFile(calls, 'utf8')).not.toContain('image load')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
