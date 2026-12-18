import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inspectReadiness, markdownReport } from './readiness.ts'
import { writeSdkEvidence } from './sdk-evidence.ts'

const candidate = 'a'.repeat(40)
const repository = 'ersinkoc/WrongForm'
const phase7 = '### P7-T16 — Security suite\n- [x] Durum\n\n## 4. Çıkış kapısı\n\n- [x] Security suite\n- [x] Browser evidence\n'
const phase8 = Array.from({ length: 15 }, (_, index) => {
  const id = 'P8-T' + String(index + 1).padStart(2, '0')
  return '### ' + id + ' — Feature\n- [x] Durum'
}).join('\n\n')
const run = {
  id: 101, head_sha: candidate, head_branch: 'main', event: 'push', path: '.github/workflows/ci.yml',
  status: 'completed', conclusion: 'success',
}

const safariReport = {
  headSha: candidate, ciRunId: run.id, browser: 'safari', platform: 'darwin', platformVersion: '26.4',
  publishedResponses: 1, attachmentSelection: 'native-file-input',
}
const reports = {
  arm64: { ...safariReport, architecture: 'arm64', version: '27.2' },
  x64: { ...safariReport, architecture: 'x64', version: '26.6' },
}
let temporary: string
let sdkDirectory: string

function prepareArchiveFixture(directory: string, commit = candidate, runId = run.id) {
  mkdirSync(directory)
  for (const name of ['schema', 'engine', 'plugin-sdk']) {
    writeFileSync(join(directory, `wrongform-${name}-1.0.0.tgz`), `${name} fixture bytes`)
  }
  writeSdkEvidence(directory, commit, runId)
}

const audit = (workflow_runs: unknown[] = [run], security = phase7, features = phase8, desktopSafariReports: unknown = reports, sdk = sdkDirectory) =>
  inspectReadiness({ candidate, repository, phase7: security, phase8: features, response: { workflow_runs }, desktopSafariReports, sdkDirectory: sdk })

describe('release candidate readiness', () => {
  beforeAll(() => {
    temporary = mkdtempSync(join(tmpdir(), 'wrongform-release-evidence-'))
    sdkDirectory = join(temporary, 'candidate')
    prepareArchiveFixture(sdkDirectory)
  })

  afterAll(() => rmSync(temporary, { recursive: true, force: true }))

  it('uses the exact candidate CI run and the completed phase markers', () => {
    const report = audit()
    expect(report.sourceAndCiPassed).toBe(true)
    expect(report.ci).toMatchObject({ url: 'https://github.com/ersinkoc/WrongForm/actions/runs/101' })
    expect(report.phase7Exit).toEqual({ passed: true, open: [] })
    expect(report.features).toHaveLength(15)
    expect(markdownReport(report)).toContain('[CI run 101](https://github.com/ersinkoc/WrongForm/actions/runs/101)')
    expect(report.sdk).toMatchObject({ state: 'passed', version: '1.0.0', archives: {
      schema: expect.stringMatching(/^[0-9a-f]{64}$/u), engine: expect.stringMatching(/^[0-9a-f]{64}$/u),
      'plugin-sdk': expect.stringMatching(/^[0-9a-f]{64}$/u),
    } })
    expect(markdownReport(report)).toContain('`wrongform-plugin-sdk-1.0.0.tgz`')
  })

  it('requires all three SDK archives from the selected CI run and verifies their bytes', () => {
    const auditSdk = (directory: string) => audit([run], phase7, phase8, reports, directory)
    expect(auditSdk(join(temporary, 'absent')).sdk.state).toBe('missing')
    expect(auditSdk(join(temporary, 'absent')).sourceAndCiPassed).toBe(false)
    const otherCommit = join(temporary, 'other-commit')
    prepareArchiveFixture(otherCommit, 'b'.repeat(40))
    const otherRun = join(temporary, 'other-run')
    prepareArchiveFixture(otherRun, candidate, 102)
    const altered = join(temporary, 'altered')
    prepareArchiveFixture(altered)
    writeFileSync(join(altered, 'wrongform-schema-1.0.0.tgz'), 'different archive bytes')
    const incomplete = join(temporary, 'incomplete')
    prepareArchiveFixture(incomplete)
    unlinkSync(join(incomplete, 'wrongform-engine-1.0.0.tgz'))
    const corrupt = join(temporary, 'corrupt-manifest')
    prepareArchiveFixture(corrupt)
    writeFileSync(join(corrupt, 'sdk-release.json'), '{}')
    for (const directory of [otherCommit, otherRun, altered, incomplete, corrupt]) {
      const report = auditSdk(directory)
      expect(report.sdk.state).toBe('invalid')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('reports the verified desktop Safari versions and accepts either architecture order', () => {
    const report = audit([run], phase7, phase8, {
      arm64: { ...reports.arm64, version: '26.6' }, x64: { ...reports.x64, version: '27.2' },
    })
    expect(report.sourceAndCiPassed).toBe(true)
    expect(report.desktopSafari.state).toBe('passed')
    expect(markdownReport(report)).toContain('arm64 Safari 26.6 (macOS 26.4)')
  })

  it('reports a coverage gap even when both native Safari jobs passed', () => {
    for (const version of ['27.1', '25.3']) {
      const report = audit([run], phase7, phase8, { ...reports, x64: { ...reports.x64, version } })
      expect(report.ci.state).toBe('passed')
      expect(report.desktopSafari.state).toBe('gap')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('requires both reports and rejects reports from other commits, attempts or browser environments', () => {
    const incomplete = audit([run], phase7, phase8, { arm64: reports.arm64 })
    expect(incomplete.desktopSafari.state).toBe('missing')
    expect(incomplete.sourceAndCiPassed).toBe(false)
    for (const patch of [
      { headSha: 'b'.repeat(40) }, { ciRunId: 99 }, { architecture: 'arm64' }, { browser: 'webkit' },
      { platform: 'ios' }, { publishedResponses: 0 }, { version: 'not a version' },
    ]) {
      const report = audit([run], phase7, phase8, { ...reports, x64: { ...reports.x64, ...patch } })
      expect(report.desktopSafari.state).toBe('invalid')
      expect(report.sourceAndCiPassed).toBe(false)
    }
    expect(audit([run], phase7, phase8, { ...reports, x64: null }).desktopSafari.state).toBe('invalid')
    expect(audit([run], phase7, phase8, null).desktopSafari.state).toBe('invalid')
  })

  it('reports unfinished phase tasks and phase exit requirements', () => {
    const report = audit([run],
      phase7.replace('[x] Browser evidence', '[ ] Browser evidence'),
      phase8.replace('P8-T06 — Feature\n- [x]', 'P8-T06 — Feature\n- [ ]')
        .replace('P8-T10 — Feature\n- [x]', 'P8-T10 — Feature\n- [?]'))
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.phase7Exit.open).toEqual(['Browser evidence'])
    expect(report.features.filter(task => task.state !== 'passed')).toEqual([
      { id: 'P8-T06', state: 'open' }, { id: 'P8-T10', state: 'approval' },
    ])
    expect(markdownReport(report)).toContain('P8-T10')
  })

  it('fails closed for missing or duplicate task markers and a missing exit section', () => {
    const report = audit([run], '### P7-T16 — Security suite\n- [x] Durum\n', phase8 + '\n' + phase8)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.features.every(task => task.state === 'invalid')).toBe(true)
    expect(report.phase7Exit.passed).toBe(false)
    const missing = audit([run], phase7, phase8.replace('P8-T11 —', 'P8-T11a —'))
    expect(missing.features.find(task => task.id === 'P8-T11')?.state).toBe('invalid')
  })

  it('does not drop malformed checkboxes or ambiguous sections', () => {
    const badCheck = audit([run], phase7 + '- [?x] Invalid marker\n')
    expect(badCheck.phase7Exit).toEqual({ passed: false, open: ['Invalid Phase 7 exit check'] })
    expect(audit([run], phase7 + '\n## 4. Çıkış kapısı\n- [x] Another section\n').phase7Exit.passed).toBe(false)
    const ambiguous = audit([run], phase7, phase8 + '\n### P8-T11 — Duplicate\nnot a checkbox\n')
    expect(ambiguous.features.find(task => task.id === 'P8-T11')?.state).toBe('invalid')
  })

  it('rejects a completed CI run from a different SHA, branch, event, or workflow', () => {
    for (const patch of [
      { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { event: 'pull_request' }, { path: '.github/workflows/other.yml' },
    ]) {
      const report = audit([{ ...run, ...patch }])
      expect(report.ci.state).toBe('mismatch')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('fails when CI is missing, pending or failed even if an older run passed', () => {
    expect(audit([]).ci.state).toBe('missing')
    expect(audit([{ ...run, status: 'in_progress', conclusion: null }, run]).ci.state).toBe('pending')
    const report = audit([{ ...run, id: 102, conclusion: 'failure' }, run])
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.ci).toMatchObject({ state: 'failed', id: 102, conclusion: 'failure' })
  })

  it('rejects malformed candidate metadata and CI evidence', () => {
    expect(() => audit([{ ...run, id: '101' }])).toThrow()
    expect(() => inspectReadiness({ candidate: 'main', repository, phase7, phase8, response: { workflow_runs: [] } })).toThrow()
  })
})
