import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { v } from '@oxog/vld'

const identitySchema = v.object({
  headSha: v.string().regex(/^[0-9a-f]{40}$/u),
  ciRunId: v.number().int().positive(),
  catalogSha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const packageSchema = v.object({ name: v.string(), version: v.string() })
const compatibilityReport = v.object({
  kernel: v.string(),
  items: v.array(v.object({ id: v.string(), source: v.string(), name: v.string(), version: v.string(), compatible: v.boolean() })),
})

export interface PluginInventory {
  readonly kernel: string
  readonly packages: readonly (v.infer<typeof packageSchema> & { readonly source: string })[]
}

export function readPluginInventory(candidate: string): PluginInventory {
  const tree = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', candidate, '--', 'plugins'], { encoding: 'utf8' })
  const names = /^plugins\/(?:examples\/)?[a-z][a-z0-9-]*\/wrongform\.plugin\.ts$/u
  function readPackage(directory: string) {
    return packageSchema.parse(JSON.parse(execFileSync('git', ['show', `${candidate}:${directory}/package.json`], { encoding: 'utf8' })))
  }
  const packages = tree.split('\0').filter(file => names.test(file)).map(file => {
    const source = file.slice(0, -'/wrongform.plugin.ts'.length)
    return { source, ...readPackage(source) }
  })
  if (!packages.length) throw new Error('Candidate tree contains no plugin manifests')
  return { kernel: readPackage('packages/kernel').version, packages }
}

export function verifyPluginCatalog(directory: string, candidate: string, runId: number, inventory: PluginInventory) {
  try {
    const identity = identitySchema.parse(JSON.parse(readFileSync(join(directory, 'plugin-catalog-evidence.json'), 'utf8')))
    if (identity.headSha !== candidate || identity.ciRunId !== runId) return { state: 'mismatch' as const }
    const bytes = readFileSync(join(directory, 'plugin-catalog.json'))
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (identity.catalogSha256 !== digest) return { state: 'invalid' as const }
    const { kernel, items } = compatibilityReport.parse(JSON.parse(bytes.toString('utf8')))
    const actual = new Map(items.map(item => [item.source, item]))
    if (kernel !== inventory.kernel || !inventory.packages.length || items.length !== inventory.packages.length || actual.size !== items.length ||
      new Set(items.map(item => item.id)).size !== items.length || inventory.packages.some(expected => {
        const found = actual.get(expected.source)
        return found?.name !== expected.name || found.version !== expected.version || found.name !== `@wrongform/plugin-${found.id}`
      })) return { state: 'mismatch' as const }
    const failed = items.filter(item => !item.compatible).map(item => item.name)
    return { state: failed.length ? 'failed' as const : 'passed' as const, count: items.length, kernel, digest, failed }
  } catch (error) {
    const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
    return { state: missing ? 'missing' as const : 'invalid' as const }
  }
}
