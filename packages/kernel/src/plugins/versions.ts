import { v } from '@oxog/vld'

type VersionCore = readonly [bigint, bigint, bigint]
interface Version {
  readonly core: VersionCore
  readonly pre: readonly string[]
}

interface PartialVersion {
  readonly version: Version
  readonly precision: number
}

type Operator = '=' | '>' | '>=' | '<' | '<='
interface Comparator {
  readonly op: Operator
  readonly version: Version
}

const PARTIAL = /^v?(0|[1-9][0-9]*|[xX*])(?:\.(0|[1-9][0-9]*|[xX*]))?(?:\.(0|[1-9][0-9]*|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const WILDCARD = /^[xX*]$/
const NUMERIC = /^[0-9]+$/
const OPERATORS = ['<=', '>=', '<', '>', '=', '~', '^'] as const

function parsePartial(source: string): PartialVersion | undefined {
  const match = PARTIAL.exec(source)
  if (!match) return

  const components = match.slice(1, 4)
  const missing = components.findIndex(part => part === undefined || WILDCARD.test(part))
  const precision = missing === -1 ? 3 : missing
  if (precision < 3 && (
    match[4] !== undefined || match[5] !== undefined ||
    components.slice(precision).some(part => part !== undefined && !WILDCARD.test(part))
  )) return

  const pre = match[4]?.split('.') ?? []
  if (pre.some(identifier => /^0[0-9]+$/.test(identifier))) return
  const core: VersionCore = [
    precision > 0 ? BigInt(match[1] ?? 0) : 0n,
    precision > 1 ? BigInt(match[2] ?? 0) : 0n,
    precision > 2 ? BigInt(match[3] ?? 0) : 0n,
  ]
  return { version: { core, pre }, precision }
}

function parseVersion(source: string): Version | undefined {
  if (source.startsWith('v')) return
  const parsed = parsePartial(source)
  return parsed?.precision === 3 ? parsed.version : undefined
}

function nextCore(version: Version, component: number): Version {
  const [major, minor, patch] = version.core
  if (component === 0) return { core: [major + 1n, 0n, 0n], pre: [] }
  if (component === 1) return { core: [major, minor + 1n, 0n], pre: [] }
  return { core: [major, minor, patch + 1n], pre: [] }
}

function before(version: Version): Comparator {
  return { op: '<', version: { core: version.core, pre: ['0'] } }
}

function expandComparator(source: string): readonly Comparator[] | undefined {
  const operator = OPERATORS.find(prefix => source.startsWith(prefix))
  const parsed = parsePartial(source.slice(operator?.length))
  if (!parsed) return
  const { version, precision } = parsed
  if (precision === 0) {
    return operator === '>' || operator === '<' ? [before(version)] : []
  }
  const atLeast: Comparator = { op: '>=', version }
  if (operator === '^' || operator === '~') {
    const [major, minor] = version.core
    let component = 0
    if (precision > 1) {
      if (operator === '~') component = 1
      else if (major === 0n) component = minor !== 0n || precision === 2 ? 1 : 2
    }
    return [atLeast, before(nextCore(version, component))]
  }
  if (precision === 3) return [{ op: operator ?? '=', version }]

  const next = nextCore(version, precision - 1)
  if (operator === '<') return [before(version)]
  if (operator === '<=') return [before(next)]
  if (operator === '>') return [{ op: '>=', version: next }]
  if (operator === '>=') return [atLeast]
  return [atLeast, before(next)]
}

function parseComparatorSet(source: string): readonly Comparator[] | undefined {
  const range = source.trim()
  if (range === '') return
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(range)
  if (hyphen) {
    const start = parsePartial(hyphen[1] ?? '')
    const end = parsePartial(hyphen[2] ?? '')
    if (!start || !end) return
    const comparators: Comparator[] = []
    if (start.precision > 0) comparators.push({ op: '>=', version: start.version })
    if (end.precision === 3) comparators.push({ op: '<=', version: end.version })
    else if (end.precision > 0) comparators.push(before(nextCore(end.version, end.precision - 1)))
    return comparators
  }

  const comparators: Comparator[] = []
  for (const token of range.replace(/(<=|>=|[<>=~^])\s+(?=[v0-9xX*])/g, '$1').split(/\s+/)) {
    const expanded = expandComparator(token)
    if (!expanded) return
    comparators.push(...expanded)
  }
  return comparators
}

function parseRange(source: string): readonly (readonly Comparator[])[] | undefined {
  const alternatives: (readonly Comparator[])[] = []
  for (const branch of source.split('||')) {
    const set = parseComparatorSet(branch)
    if (!set) return
    alternatives.push(set)
  }
  return alternatives
}

function compareCore(left: VersionCore, right: VersionCore): number {
  for (const index of [0, 1, 2] as const) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1
  }
  return 0
}

function compareVersions(left: Version, right: Version): number {
  const core = compareCore(left.core, right.core)
  if (core !== 0) return core
  if (!left.pre.length) return right.pre.length ? 1 : 0
  if (!right.pre.length) return -1
  for (const [index, item] of left.pre.entries()) {
    const other = right.pre[index]
    if (other === undefined) return 1
    if (item === other) continue
    const leftNumeric = NUMERIC.test(item)
    const rightNumeric = NUMERIC.test(other)
    if (leftNumeric && rightNumeric) return BigInt(item) < BigInt(other) ? -1 : 1
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    return item < other ? -1 : 1
  }
  return left.pre.length - right.pre.length
}

function matches(version: Version, comparator: Comparator): boolean {
  const order = compareVersions(version, comparator.version)
  switch (comparator.op) {
    case '=': return order === 0
    case '<': return order < 0
    case '<=': return order <= 0
    case '>': return order > 0
    case '>=': return order >= 0
  }
}

export const versionSchema = v.string().refine(source => parseVersion(source) !== undefined, 'Expected a SemVer version.')
export const versionRangeSchema = v.string().refine(source => parseRange(source) !== undefined, 'Expected a SemVer range.')

export function satisfiesVersionRange(source: string, range: string): boolean {
  const version = parseVersion(source)
  const alternatives = parseRange(range)
  if (!version || !alternatives) return false
  return alternatives.some(set => {
    if (version.pre.length && !set.some(comparator => (
      comparator.version.pre.length && compareCore(version.core, comparator.version.core) === 0
    ))) return false
    return set.every(comparator => matches(version, comparator))
  })
}
