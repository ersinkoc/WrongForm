import { createHash } from 'node:crypto'
import { access, readFile, writeFile } from 'node:fs/promises'
import { v } from '@oxog/vld'

const sourceSha256 = '8201b20eec2908c3380ac600c91c8ba746346fbb808859366abb232027532311'
const level2IdentifiersSha256 = 'f387fdbcc3a2d7d3a1dd4388a89f6fb57fa477ccba194db207529bca7e26fae4'
const start = '<!-- asvs-level-2:start -->'
const end = '<!-- asvs-level-2:end -->'
const openHeading = '\n## Known open requirements\n'
const notApplicableHeading = '\n## Not applicable to the bundled distribution\n'
const sourceSchema = v.object({ requirements: v.array(v.object({
  req_id: v.string().regex(/^V[1-9]\d*\.[1-9]\d*\.[1-9]\d*$/u),
  L: v.enum(['1', '2', '3']),
})) })

type Status = 'mapped' | 'open' | 'notApplicable' | 'pending'
type ChecklistRow = Record<Status, string[]>
type LocalEvidenceLookup = (target: URL) => Promise<void>
export interface AsvsAssessment {
  readonly state: 'missing' | 'invalid' | 'open' | 'passed'
  readonly awaiting: readonly string[]
  readonly trackedOpen: readonly string[]
}

async function setEvidence(
  text: string, status: Exclude<Status, 'pending'>, statuses: Map<string, Status>, document: URL, checkLocalEvidence: LocalEvidenceLookup,
) {
  for (const [, version, id, body] of text.matchAll(/^\| (v\d+\.\d+\.\d+)-([\d.]+) \| (.+)$/gmu)) {
    if (version !== 'v5.0.0' || !id || !body) throw new Error('Invalid ASVS evidence row')
    const current = statuses.get(id)
    if (current === undefined) throw new Error(`Evidence for ASVS identifier outside the target levels: ${id}`)
    if (current !== 'pending') throw new Error(`Duplicate evidence for ASVS identifier: ${id}`)
    const [reason, sources] = status === 'notApplicable' ? body.split(' | ', 2) : [undefined, body]
    if (status === 'notApplicable' && !reason?.trim()) throw new Error(`ASVS applicability decision requires a reason: ${id}`)
    const links = [...(sources ?? '').matchAll(/\[[^\]]+\]\(([^)]+)\)/gu)]
    if (!links.length) throw new Error(`ASVS evidence requires a link: ${id}`)
    let hasLocalEvidence = false
    for (const [, href] of links) {
      if (!href) throw new Error(`Empty ASVS evidence link: ${id}`)
      const target = new URL(href, document)
      if (target.protocol === 'file:') {
        await checkLocalEvidence(target).catch(() => { throw new Error(`Missing local evidence for ${id}: ${href}`) })
        hasLocalEvidence = true
      }
    }
    if (status === 'notApplicable' && !hasLocalEvidence) throw new Error(`ASVS applicability decision requires local evidence: ${id}`)
    statuses.set(id, status)
  }
}

function renderChecklist(rows: ReadonlyMap<string, ChecklistRow>) {
  const counts = { mapped: 0, open: 0, notApplicable: 0, pending: 0 }
  const format = (ids: readonly string[]) => ids.length ? ids.join(', ') : '—'
  const lines = [...rows].map(([chapter, row]) => {
    counts.mapped += row.mapped.length
    counts.open += row.open.length
    counts.notApplicable += row.notApplicable.length
    counts.pending += row.pending.length
    return `| V${chapter} | ${format(row.mapped)} | ${format(row.open)} | ${format(row.notApplicable)} | ${format(row.pending)} |`
  })
  return [
    `**${counts.mapped} mapped, ${counts.open} tracked open, ${counts.notApplicable} not applicable, ${counts.pending} awaiting assessment**`,
    '',
    '| Chapter | Mapped evidence | Tracked open | Not applicable | Awaiting assessment |',
    '| --- | --- | --- | --- | --- |',
    ...lines,
  ].join('\n')
}

export async function updateAsvsChecklist(input: unknown, markdown: string, document: URL, checkLocalEvidence: LocalEvidenceLookup = access) {
  const { requirements } = sourceSchema.parse(input)
  const seen = new Set<string>()
  const statuses = new Map<string, Status>()
  for (const { req_id, L } of requirements) {
    if (seen.has(req_id)) throw new Error(`Duplicate ASVS identifier: ${req_id}`)
    seen.add(req_id)
    if (L !== '3') statuses.set(req_id.slice(1), 'pending')
  }
  const [before, generated, ...extraStarts] = markdown.split(start)
  const after = generated?.split(end)
  if (before === undefined || extraStarts.length || after?.length !== 2) throw new Error('Expected one ASVS checklist marker pair')
  const [applicable, notApplicable, ...extraNotApplicable] = before.split(notApplicableHeading)
  if (applicable === undefined || notApplicable === undefined || extraNotApplicable.length) throw new Error('Expected one applicability decisions section')
  const [mapped, open, ...extraOpen] = applicable.split(openHeading)
  if (mapped === undefined || open === undefined || extraOpen.length) throw new Error('Expected one known-open requirements section')
  await setEvidence(mapped, 'mapped', statuses, document, checkLocalEvidence)
  await setEvidence(open, 'open', statuses, document, checkLocalEvidence)
  await setEvidence(notApplicable, 'notApplicable', statuses, document, checkLocalEvidence)

  const rows = new Map<string, ChecklistRow>()
  for (const [id, status] of statuses) {
    const chapter = id.slice(0, id.indexOf('.'))
    const row = rows.get(chapter) ?? { mapped: [], open: [], notApplicable: [], pending: [] }
    row[status].push(id)
    rows.set(chapter, row)
  }
  return `${before}${start}\n\n${renderChecklist(rows)}\n\n${end}${after[1]}`
}

export async function inspectAsvsChecklist(markdown: string | undefined, document: URL,
  checkLocalEvidence: LocalEvidenceLookup = access): Promise<AsvsAssessment> {
  if (markdown === undefined) return { state: 'missing', awaiting: [], trackedOpen: [] }
  const invalid = { state: 'invalid', awaiting: [], trackedOpen: [] } as const
  const checklist = markdown.split(start)[1]?.split(end)[0] ?? ''
  const ids = checklist.match(/\b\d+\.\d+\.\d+\b/gu) ?? []
  if (createHash('sha256').update([...ids].sort().join('\n')).digest('hex') !== level2IdentifiersSha256) return invalid

  const requirements = ids.sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
    .map(id => ({ req_id: `V${id}`, L: '2' }))
  try {
    if (await updateAsvsChecklist({ requirements }, markdown, document, checkLocalEvidence) !== markdown) return invalid
    const rows = [...checklist.matchAll(/^\| V\d+ \| [^|]+ \| ([^|]+) \| [^|]+ \| ([^|]+) \|$/gmu)]
    const identifiers = (column: 1 | 2) => rows.flatMap(row => (row[column] ?? '').match(/\b\d+\.\d+\.\d+\b/gu) ?? [])
    const awaiting = identifiers(2)
    return { state: awaiting.length ? 'open' : 'passed', awaiting, trackedOpen: identifiers(1) }
  } catch {
    return invalid
  }
}

if (import.meta.main) {
  const [, , path, mode] = process.argv
  if (!path || (mode !== undefined && mode !== '--check')) throw new Error('Usage: node tooling/security/asvs-checklist.ts CATALOGUE_JSON [--check]')
  const bytes = await readFile(path)
  if (createHash('sha256').update(bytes).digest('hex') !== sourceSha256) throw new Error('Unexpected ASVS 5.0.0 catalogue checksum')
  const document = new URL('../../docs/security/asvs.md', import.meta.url)
  const current = await readFile(document, 'utf8')
  const updated = await updateAsvsChecklist(JSON.parse(bytes.toString('utf8')), current, document)
  if (mode === '--check') {
    if (current !== updated) throw new Error('Regenerate the ASVS Level 2 checklist before release review')
  } else {
    await writeFile(document, updated)
  }
}
