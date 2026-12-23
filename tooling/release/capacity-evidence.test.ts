import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { inspectCapacityEvidence, recordedFullCapacity } from './capacity-evidence.ts'

const candidate = 'a'.repeat(40)
const measured = {
  mode: 'full', status: 'measured', headSha: candidate, sourceClean: true,
  organizations: 1_000, versions: 100_000, responses: 50_000_000, measuredFormResponses: 1_000_000,
  postgres: '19.0', databaseBytes: 100_992_784_927,
  p95Ms: { first: 19, continuation: 38 },
  samplesMs: { first: Array.from({ length: 20 }, (_, i) => 20 - i), continuation: Array.from({ length: 20 }, (_, i) => 2 * (20 - i)) },
}

test('requires a clean candidate and the full measured installation', () => {
  expect(inspectCapacityEvidence(measured, candidate)).toMatchObject({ state: 'passed', p95Ms: measured.p95Ms })
  expect(inspectCapacityEvidence(measured, 'b'.repeat(40))).toMatchObject({ state: 'mismatch', headSha: candidate })
  expect(inspectCapacityEvidence({ ...measured, sourceClean: false }, candidate)).toMatchObject({ state: 'unbound' })
  expect(inspectCapacityEvidence({ ...measured, organizations: 999 }, candidate)).toEqual({ state: 'invalid' })
  expect(inspectCapacityEvidence({ ...measured, mode: 'smoke', organizations: 4, versions: 12, responses: 40_000,
    measuredFormResponses: 10_000 }, candidate)).toMatchObject({ state: 'partial' })
  expect(inspectCapacityEvidence({ mode: 'full', status: 'insufficient-disk' }, candidate)).toEqual({ state: 'incomplete' })
  expect(inspectCapacityEvidence({ mode: 'smoke', status: 'insufficient-disk' }, candidate)).toEqual({ state: 'incomplete' })
  expect(inspectCapacityEvidence({ mode: 'smoke', status: 'seeding' }, candidate)).toEqual({ state: 'invalid' })
})

test('accepts a candidate regression run only together with the recorded full rehearsal', () => {
  const regression = { ...measured, mode: 'regression', responses: 10_000_000 }
  const recorded = recordedFullCapacity()
  expect(inspectCapacityEvidence(regression, candidate, recorded)).toMatchObject({ state: 'passed', mode: 'regression' })
  expect(inspectCapacityEvidence(regression, candidate)).toMatchObject({ state: 'partial' })
  expect(inspectCapacityEvidence(regression, candidate, regression)).toMatchObject({ state: 'partial' })
  expect(inspectCapacityEvidence(regression, candidate, { ...measured, samplesMs: { ...measured.samplesMs, first: Array<number>(20).fill(500) },
    p95Ms: { ...measured.p95Ms, first: 500 } })).toMatchObject({ state: 'partial' })
  expect(inspectCapacityEvidence(regression, 'b'.repeat(40), recorded)).toMatchObject({ state: 'mismatch' })
  expect(inspectCapacityEvidence({ ...regression, sourceClean: false }, candidate, recorded)).toMatchObject({ state: 'unbound' })
  expect(inspectCapacityEvidence({ ...regression, responses: 50_000_000 }, candidate, recorded)).toEqual({ state: 'invalid' })
  expect(inspectCapacityEvidence({ mode: 'regression', status: 'seeding' }, candidate, recorded)).toEqual({ state: 'incomplete' })
})

test('recalculates the nearest-rank percentiles and enforces the strict threshold', () => {
  expect(inspectCapacityEvidence({ ...measured, p95Ms: { first: 20, continuation: 38 } }, candidate)).toEqual({ state: 'invalid' })
  expect(inspectCapacityEvidence({ ...measured, samplesMs: { ...measured.samplesMs, first: Array<number>(19).fill(5) } }, candidate))
    .toEqual({ state: 'invalid' })
  expect(inspectCapacityEvidence({ ...measured, samplesMs: { ...measured.samplesMs, first: Array<number>(20).fill(500) },
    p95Ms: { ...measured.p95Ms, first: 500 } }, candidate)).toMatchObject({ state: 'failed', p95Ms: { first: 500 } })
})

test('keeps the historic full run inspectable without accepting it as a new candidate', () => {
  const historic: unknown = JSON.parse(readFileSync(new URL('../../docs/operations/evidence/shared-installation-capacity-932a6a53.json',
    import.meta.url), 'utf8'))
  expect(inspectCapacityEvidence(historic, candidate)).toMatchObject({ state: 'unbound', mode: 'full',
    p95Ms: { first: 30.975736001506448, continuation: 88.12962800078094 } })
})
