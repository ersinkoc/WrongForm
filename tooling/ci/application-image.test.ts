import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
    await expect(run('load', [checksum, imageId])).resolves.toMatchObject({
      stdout: `${imageId}\n`, stderr: expect.stringContaining('Loaded image'),
    })
    await expect(run('load', [checksum, 'sha256:' + 'c'.repeat(64)])).rejects.toMatchObject({
      stderr: expect.stringContaining('Application image ID does not match'),
    })

    const layout = join(directory, 'oci')
    await mkdir(join(layout, 'blobs', 'sha256'), { recursive: true })
    async function blob(value: object) {
      const contents = JSON.stringify(value)
      const hash = createHash('sha256').update(contents).digest('hex')
      await writeFile(join(layout, 'blobs', 'sha256', hash), contents)
      return 'sha256:' + hash
    }
    const configuration = await blob({ os: 'linux', architecture: 'amd64' })
    const manifestType = 'application/vnd.oci.image.manifest.v1+json'
    const indexType = 'application/vnd.oci.image.index.v1+json'
    const manifest = await blob({ mediaType: manifestType, config: { digest: configuration } })
    const amd64 = { mediaType: manifestType, digest: manifest, platform: { os: 'linux', architecture: 'amd64' } }
    const index = await blob({ mediaType: indexType, manifests: [amd64] })
    const wrongConfig = await blob({ os: 'linux', architecture: 'arm64' })
    const wrongManifest = await blob({ mediaType: manifestType, config: { digest: wrongConfig } })
    const wrongPlatformIndex = await blob({ mediaType: indexType, manifests: [{ ...amd64, platform: { os: 'linux', architecture: 'arm64' } }] })
    await writeFile(join(layout, 'manifest.json'), JSON.stringify([
      { RepoTags: ['wrongform:ci-deployment'], Config: 'blobs/sha256/' + configuration.slice(7) },
    ]))
    await writeFile(join(layout, 'index.json'), JSON.stringify({ manifests: [
      amd64, { mediaType: indexType, digest: index }, { mediaType: manifestType, digest: wrongManifest },
      { mediaType: indexType, digest: wrongPlatformIndex },
    ] }))
    async function pack() {
      await exec('tar', ['-czf', archive, '-C', layout, 'manifest.json', 'index.json', 'blobs'])
      return createHash('sha256').update(await readFile(archive)).digest('hex')
    }
    const portableChecksum = await pack()
    const metadataFor = (id: string) => valid.replace(imageId, id)
    await expect(run('load', [portableChecksum, configuration], metadataFor(manifest))).resolves.toMatchObject({ stdout: `${manifest}\n` })
    await expect(run('load', [portableChecksum, manifest], metadataFor(configuration))).resolves.toBeDefined()
    await expect(run('load', [portableChecksum, configuration], metadataFor(index))).resolves.toBeDefined()
    for (const id of [imageId, wrongManifest, wrongPlatformIndex]) {
      await expect(run('load', [portableChecksum, configuration], metadataFor(id))).rejects.toMatchObject({
        stderr: expect.stringContaining('Application image ID does not match'),
      })
    }
    await writeFile(join(layout, 'blobs', 'sha256', manifest.slice(7)), JSON.stringify({ config: { digest: configuration } }))
    await expect(run('load', [await pack(), configuration], metadataFor(manifest))).rejects.toMatchObject({
      stderr: expect.stringContaining('Application image ID does not match'),
    })
    await writeFile(calls, '')
    await writeFile(archive, 'corrupted archive')
    await expect(run('load', [checksum, imageId])).rejects.toMatchObject({ stderr: expect.stringContaining('Application archive checksum does not match') })
    expect(await readFile(calls, 'utf8')).toBe('')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
