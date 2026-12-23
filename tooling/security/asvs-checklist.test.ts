import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { inspectAsvsChecklist, updateAsvsChecklist } from './asvs-checklist.js'

const document = new URL('../../docs/security/asvs.md', import.meta.url)
const catalogue = {
  requirements: [
    { req_id: 'V1.1.1', L: '1' },
    { req_id: 'V1.2.1', L: '2' },
    { req_id: 'V1.2.2', L: '3' },
    { req_id: 'V2.1.1', L: '2' },
    { req_id: 'V2.1.2', L: '2' },
  ],
}
const markers = '<!-- asvs-level-2:start -->\n<!-- asvs-level-2:end -->'
const evidence = '| v5.0.0-1.1.1 | [Evidence](../../AGENTS.md) | Fixture scope |'
const open = '| v5.0.0-1.2.1 | Open. [Decision](../../AGENTS.md) |'
const notApplicable = '| v5.0.0-2.1.1 | Fixture excludes this protocol. | [Architecture](../../AGENTS.md) |'
const documentWith = (mapped = evidence, tracked = open, excluded = notApplicable) =>
  `# ASVS\n\n${mapped}\n\n## Known open requirements\n\n${tracked}\n\n## Not applicable to the bundled distribution\n\n${excluded}\n\n${markers}\n`

test('accounts for the target levels once and retains the authored evidence', async () => {
  const markdown = documentWith()
  const result = await updateAsvsChecklist(catalogue, markdown, document)
  expect(result).toContain(evidence)
  expect(result).toContain(open)
  expect(result).toContain(notApplicable)
  expect(result).toContain('1 mapped, 1 tracked open, 1 not applicable, 1 awaiting assessment')
  expect(result).toContain('| V1 | 1.1.1 | 1.2.1 | — | — |')
  expect(result).toContain('| V2 | — | — | 2.1.1 | 2.1.2 |')
  expect(result).not.toContain('1.2.2')
  expect(await updateAsvsChecklist(catalogue, result, document)).toBe(result)
})

test('requires a separate reason and local evidence for each applicability decision', async () => {
  const reason = 'Fixture excludes this protocol.'
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence, open, notApplicable.replace(reason, '')), document))
    .rejects.toThrow('requires a reason')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence, open, notApplicable.replace('../../AGENTS.md', 'https://example.test/architecture')), document))
    .rejects.toThrow('requires local evidence')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence, open, notApplicable.replace('2.1.1', '1.2.1')), document))
    .rejects.toThrow('Duplicate evidence')
})

test('rejects duplicate, unknown and unsupported evidence records', async () => {
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence + '\n' + evidence), document)).rejects.toThrow('Duplicate evidence')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence.replace('v5.0.0', 'v5.0.1')), document)).rejects.toThrow('Invalid ASVS evidence row')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence.replace('1.1.1', '1.2.2')), document)).rejects.toThrow('outside the target')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence.replace('../../AGENTS.md', './missing.md')), document)).rejects.toThrow('Missing local evidence')
  await expect(updateAsvsChecklist(catalogue, documentWith(evidence.replace('[Evidence](../../AGENTS.md)', 'Fixture')), document)).rejects.toThrow('requires a link')
  await expect(updateAsvsChecklist({
    requirements: [...catalogue.requirements, catalogue.requirements[0]],
  }, documentWith(), document)).rejects.toThrow('Duplicate ASVS identifier')
})

test('keeps the release document synchronized with the complete Level 1 and 2 identifier set', async () => {
  const markdown = await readFile(document, 'utf8')
  const checklist = markdown.split('<!-- asvs-level-2:start -->')[1]?.split('<!-- asvs-level-2:end -->')[0] ?? ''
  const ids = checklist.match(/\b\d+\.\d+\.\d+\b/gu) ?? []
  expect(ids).toHaveLength(253)
  // Digest of the sorted identifier lines in the pinned ASVS catalogue.
  expect(createHash('sha256').update([...ids].sort().join('\n')).digest('hex'))
    .toBe('f387fdbcc3a2d7d3a1dd4388a89f6fb57fa477ccba194db207529bca7e26fae4')
  const sorted = ids.sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
  const requirements = sorted.map(id => ({ req_id: `V${id}`, L: '2' }))
  expect(await updateAsvsChecklist({ requirements }, markdown, document)).toBe(markdown)
})

test('reports missing or stale candidate assessments and verifies candidate evidence paths', async () => {
  const markdown = await readFile(document, 'utf8')
  const status = await inspectAsvsChecklist(markdown, document)
  expect(status.state).toMatch(/^(?:open|passed)$/u)
  expect(markdown).toContain(`${status.trackedOpen.length} tracked open`)
  expect(status.trackedOpen).toContain('6.2.12')
  expect(status.trackedOpen).not.toContain('6.2.4')
  expect(await inspectAsvsChecklist(undefined, document)).toEqual({ state: 'missing', awaiting: [], trackedOpen: [] })
  expect(await inspectAsvsChecklist(markdown.replace('| V17 |', '| V18 |'), document))
    .toEqual({ state: 'invalid', awaiting: [], trackedOpen: [] })
  expect(await inspectAsvsChecklist(markdown.replace('17.3.2 | — |', '17.3.1 | — |'), document))
    .toEqual({ state: 'invalid', awaiting: [], trackedOpen: [] })
  const evaluatedPaths = new Set<string>()
  const candidateLookup = async (target: URL) => {
    evaluatedPaths.add(target.pathname)
    if (target.pathname.endsWith('/deploy/docker-compose.yml')) throw new Error('No file at candidate commit')
  }
  expect(await inspectAsvsChecklist(markdown, document, candidateLookup)).toEqual({ state: 'invalid', awaiting: [], trackedOpen: [] })
  expect([...evaluatedPaths].some(path => path.endsWith('/deploy/docker-compose.yml'))).toBe(true)

  const generated = markdown.split('<!-- asvs-level-2:start -->')[1]?.split('<!-- asvs-level-2:end -->')[0] ?? ''
  const ids = (generated.match(/\b\d+\.\d+\.\d+\b/gu) ?? []).sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
  const decisions = status.awaiting.map(id => `| v5.0.0-${id} | Fixture review. [Evidence](../../AGENTS.md) |`).join('\n')
  const assessed = markdown.replace('## Known open requirements\n', `## Known open requirements\n\n${decisions}\n`)
  const complete = await updateAsvsChecklist({ requirements: ids.map(id => ({ req_id: `V${id}`, L: '2' })) }, assessed, document)
  expect(await inspectAsvsChecklist(complete, document)).toMatchObject({ state: 'passed', awaiting: [] })
})
