import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { updateAsvsChecklist } from './asvs-checklist.js'

const document = new URL('../../docs/security/asvs.md', import.meta.url)
const catalogue = {
  requirements: [
    { req_id: 'V1.1.1', L: '1' },
    { req_id: 'V1.2.1', L: '2' },
    { req_id: 'V1.2.2', L: '3' },
    { req_id: 'V2.1.1', L: '2' },
  ],
}
const markers = '<!-- asvs-level-2:start -->\n<!-- asvs-level-2:end -->'
const evidence = '| v5.0.0-1.1.1 | [Evidence](../../AGENTS.md) | Fixture scope |'
const open = '| v5.0.0-1.2.1 | Open. [Decision](../../AGENTS.md) |'
const documentWith = (mapped = evidence, tracked = open) =>
  `# ASVS\n\n${mapped}\n\n## Known open requirements\n\n${tracked}\n\n${markers}\n`

test('accounts for the target levels once and retains the authored evidence', async () => {
  const markdown = documentWith()
  const result = await updateAsvsChecklist(catalogue, markdown, document)
  expect(result).toContain(evidence)
  expect(result).toContain(open)
  expect(result).toContain('1 mapped, 1 tracked open, 1 awaiting assessment')
  expect(result).toContain('| V1 | 1.1.1 | 1.2.1 | — |')
  expect(result).toContain('| V2 | — | — | 2.1.1 |')
  expect(result).not.toContain('1.2.2')
  expect(await updateAsvsChecklist(catalogue, result, document)).toBe(result)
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
