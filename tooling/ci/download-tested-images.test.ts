import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./download-tested-images.sh', import.meta.url))
const workspace = fileURLToPath(new URL('../..', import.meta.url))

test.runIf(process.platform === 'linux')('downloads image evidence only from successful main push CI in this history', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-ci-images-'))
  const run = join(directory, 'run.json')
  const calls = join(directory, 'downloads')
  try {
    const candidate = (await exec('git', ['rev-parse', 'HEAD'], { cwd: workspace })).stdout.trim()
    const result = {
      id: 123, head_sha: candidate, head_branch: 'main', event: 'push',
      status: 'completed', conclusion: 'success', path: '.github/workflows/ci.yml',
      repository: { full_name: 'example/WrongForm' }, head_repository: { full_name: 'example/WrongForm' },
    }
    await writeFile(join(directory, 'gh'), `#!/usr/bin/env bash
      set -eu
      if [[ "$*" == "api repos/example/WrongForm/actions/runs/123" ]]; then
        cat -- "$CI_IMAGE_TEST_RUN"
      elif [[ "$1 $2 $3" == "run download 123" ]]; then
        printf '%s\\n' "$*" >> "$CI_IMAGE_TEST_DOWNLOADS"
      else
        exit 2
      fi
    `, { mode: 0o700 })
    const download = () => exec('bash', [script, 'example/WrongForm', '123', directory], {
      cwd: workspace,
      env: { ...process.env, PATH: directory + ':' + process.env.PATH,
        CI_IMAGE_TEST_RUN: run, CI_IMAGE_TEST_DOWNLOADS: calls },
    })

    for (const invalid of [
      { conclusion: 'failure' },
      { status: 'in_progress' },
      { id: 124 },
      { path: '.github/workflows/release.yml' },
      { event: 'pull_request' },
      { head_branch: 'feature' },
      { head_repository: { full_name: 'other/WrongForm' } },
      { head_sha: 'a'.repeat(40) },
    ]) {
      await writeFile(run, JSON.stringify({ ...result, ...invalid }))
      await expect(download()).rejects.toMatchObject({ stderr: expect.stringContaining('main') })
    }
    await expect(readFile(calls)).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(run, JSON.stringify(result))
    expect((await download()).stdout.trim()).toBe(candidate)
    expect((await readFile(calls, 'utf8')).trim().split('\n')).toEqual([
      `run download 123 --repo example/WrongForm --name wrongform-tested-images --dir ${directory}/images`,
      `run download 123 --repo example/WrongForm --name wrongform-archive-rehearsal --dir ${directory}/rehearsal`,
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
