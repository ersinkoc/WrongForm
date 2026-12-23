import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const exec = promisify(execFile)
const script = fileURLToPath(new URL('./download-accepted-candidate.sh', import.meta.url))
const candidate = 'a'.repeat(40)
const accepted = { candidate, ci: { id: 7 }, automatedAcceptancePassed: true, candidateAcceptancePassed: true }
const listed = { head_branch: 'main', conclusion: 'success', head_repository: { full_name: 'team/product' } }

test.runIf(process.platform === 'linux')('finds the accepted report for one commit and CI run', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-accepted-'))
  const output = join(directory, 'output')
  try {
    await writeFile(join(directory, 'gh'), `#!/usr/bin/env bash
      set -eu
      if [[ "$1" == api ]]; then printf '%s' "$FAKE_RUNS"; exit; fi
      report=$(jq -c --arg run "$3" '.[$run] // empty' <<< "$FAKE_REPORTS")
      [[ -n "$report" ]] || exit 1
      mkdir -p "\${@: -1}"
      printf '%s' "$report" > "\${@: -1}/wrongform-release-candidate.json"
    `, { mode: 0o700 })
    const find = (reports: Record<string, unknown>, run: object = {}) => exec('bash', [script, 'team/product', candidate, '7', output], {
      env: { ...process.env, PATH: directory + ':' + process.env.PATH, FAKE_REPORTS: JSON.stringify(reports),
        FAKE_RUNS: JSON.stringify({ workflow_runs: [30, 20, 10].map(id => ({ ...listed, id, ...run })) }) },
    })

    for (const change of [{ candidate: 'b'.repeat(40) }, { ci: { id: 8 } }, { automatedAcceptancePassed: false },
      { candidateAcceptancePassed: false }, { candidateAcceptancePassed: 'true' }]) {
      await expect(find({ 20: { ...accepted, ...change } })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('No accepted candidate report') })
    }
    await expect(find({ 20: accepted }, { head_repository: { full_name: 'fork/product' } })).rejects.toMatchObject({ code: 1 })
    await expect(readFile(join(output, 'wrongform-release-candidate.json'))).rejects.toMatchObject({ code: 'ENOENT' })

    // Run 30 has no report and run 20 covers another commit.
    expect((await find({ 20: { ...accepted, candidate: 'b'.repeat(40) }, 10: accepted })).stdout).toBe('10\n')
    expect(JSON.parse(await readFile(join(output, 'wrongform-release-candidate.json'), 'utf8'))).toEqual(accepted)
    await expect(exec('bash', [script, 'team/product', 'main', '7', output])).rejects.toMatchObject({ code: 2 })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
