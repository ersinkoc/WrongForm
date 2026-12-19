import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const loader = fileURLToPath(new URL('./load-tested-images.sh', import.meta.url))
const candidate = 'a'.repeat(40)
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

test.runIf(process.platform === 'linux')('checks the exact CI archive before loading both images', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-tested-images-'))
  const raw = join(directory, 'images.tar')
  const archive = join(directory, 'images.tar.gz')
  const report = join(directory, 'report.json')
  const calls = join(directory, 'docker-calls')
  try {
    const images = await Promise.all(['application', 'renderer'].map(async component => {
      const config = JSON.stringify({ config: { Labels: {
        'io.wrongform.component': component, 'org.opencontainers.image.revision': candidate,
      } } })
      const hash = sha256(config)
      const file = hash + '.json'
      await writeFile(join(directory, file), config)
      return { file, digest: 'sha256:' + hash }
    }))
    await writeFile(join(directory, 'manifest.json'), JSON.stringify(images.map(({ file }) => ({ Config: file }))))
    await exec('tar', ['-cf', raw, 'manifest.json', ...images.map(({ file }) => file)], { cwd: directory })
    const data = await readFile(raw)
    await writeFile(archive, gzipSync(data))
    await writeFile(join(directory, 'docker'), `#!/usr/bin/env bash
      test "$1 $2 $3" = "image load --input"
      cat -- "$4" > "$TESTED_IMAGES_CALLS"
    `, { mode: 0o700 })
    const evidence = {
      version: 1, headSha: candidate, revision: candidate, ciRunId: 123,
      archiveSha256: sha256(data),
      configurationDigests: { application: images[0]?.digest, renderer: images[1]?.digest },
    }

    function load(runId = '123') {
      return exec('bash', [loader, archive, report, candidate, runId], {
        env: { ...process.env, PATH: directory + ':' + process.env.PATH, TESTED_IMAGES_CALLS: calls },
      })
    }

    await writeFile(report, JSON.stringify(evidence))
    await expect(load('124')).rejects.toMatchObject({ stderr: expect.stringContaining('candidate and CI run') })
    await writeFile(report, JSON.stringify({ ...evidence, archiveSha256: '0'.repeat(64) }))
    await expect(load()).rejects.toMatchObject({ stderr: expect.stringContaining('archive checksum') })
    await writeFile(report, JSON.stringify({ ...evidence, configurationDigests: {
      ...evidence.configurationDigests, renderer: 'sha256:' + '0'.repeat(64),
    } }))
    await expect(load()).rejects.toMatchObject({ stderr: expect.stringContaining('configuration digests') })
    await expect(readFile(calls)).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(report, JSON.stringify(evidence))
    await load()
    expect(await readFile(calls)).toEqual(data)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
