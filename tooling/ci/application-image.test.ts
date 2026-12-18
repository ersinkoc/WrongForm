import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./application-image.sh', import.meta.url))
const revision = 'a'.repeat(40)
const imageId = 'sha256:' + 'b'.repeat(64)
const valid = `linux/amd64 ${revision} application ${imageId}`

test.runIf(process.platform === 'linux')('shares one immutable application image and rejects inconsistent archive and image metadata', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-application-image-'))
  try {
    const calls = join(directory, 'docker-calls')
    const docker = join(directory, 'docker')
    const archive = join(directory, 'image.tar.gz')
    await writeFile(docker, `#!/usr/bin/env bash
      set -euo pipefail
      printf '%s\n' "$*" >> "$WRONGFORM_TEST_DOCKER_CALLS"
      case "$1 $2" in
        'image save') printf 'synthetic image archive' ;;
        'image load') echo 'Loaded image: wrongform:ci-deployment' ;;
        'image inspect') printf '%s\n' "$WRONGFORM_TEST_IMAGE_METADATA" ;;
        *) exit 2 ;;
      esac
    `)
    await chmod(docker, 0o700)

    function run(mode: 'save' | 'load', args: readonly string[] = [], metadata = valid) {
      return exec('bash', [script, mode, 'wrongform:ci-deployment', revision, archive, ...args], {
        env: { ...process.env, PATH: directory + ':' + process.env.PATH,
          WRONGFORM_TEST_DOCKER_CALLS: calls, WRONGFORM_TEST_IMAGE_METADATA: metadata },
      })
    }

    for (const metadata of [valid.replace('amd64', 'arm64'), valid.replace(revision, 'c'.repeat(40)), valid.replace('application', 'renderer')]) {
      await expect(run('save', [], metadata)).rejects.toMatchObject({ stderr: expect.stringContaining('Application image metadata does not match') })
    }
    expect(await readFile(calls, 'utf8')).not.toContain('image save')
    const { stdout } = await run('save')
    const checksum = /^archive-sha256=([a-f0-9]{64})$/mu.exec(stdout)?.[1] ?? expect.unreachable('Missing archive checksum')
    expect(stdout).toContain(`image-id=${imageId}\n`)
    await expect(run('load', [checksum, imageId])).resolves.toMatchObject({ stderr: expect.stringContaining('Loaded image') })
    await expect(run('load', [checksum, 'sha256:' + 'c'.repeat(64)])).rejects.toMatchObject({
      stderr: expect.stringContaining('Application image ID does not match'),
    })
    await writeFile(calls, '')
    await writeFile(archive, 'corrupted archive')
    await expect(run('load', [checksum, imageId])).rejects.toMatchObject({ stderr: expect.stringContaining('Application archive checksum does not match') })
    expect(await readFile(calls, 'utf8')).toBe('')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
