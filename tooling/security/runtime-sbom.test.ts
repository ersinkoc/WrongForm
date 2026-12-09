import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'

const component = v.object({ 'bom-ref': v.string(), name: v.string(), type: v.string() })
const bomSchema = v.object({
  bomFormat: v.literal('CycloneDX'), specVersion: v.literal('1.7'),
  metadata: v.object({ component }),
  components: v.array(component),
  dependencies: v.array(v.object({ ref: v.string(), dependsOn: v.array(v.string()) })),
})

test('reports the production dependency graph for the packaged applications', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-sbom-test-'))
  try {
    const report = join(directory, 'runtime.cdx.json')
    execFileSync('pnpm', ['sbom:runtime', '--out', report], { cwd: new URL('../../', import.meta.url) })
    const bom = bomSchema.parse(JSON.parse(await readFile(report, 'utf8')))
    expect(bom.metadata.component).toMatchObject({ name: 'wrongform', type: 'application' })
    const names = new Set(bom.components.map(entry => entry.name))
    for (const name of ['cli', 'postgres', 'plugin-auth-password', 'react', 'playwright-core']) {
      expect(names.has(name), name).toBe(true)
    }
    for (const name of ['vitest', 'typescript', 'codeguardian']) expect(names.has(name), name).toBe(false)
    const refs = new Set([bom.metadata.component['bom-ref'], ...bom.components.map(entry => entry['bom-ref'])])
    const root = bom.dependencies.find(entry => entry.ref === bom.metadata.component['bom-ref'])
    expect(root?.dependsOn.length).toBeGreaterThan(0)
    expect(bom.dependencies.every(entry => refs.has(entry.ref) && entry.dependsOn.every(ref => refs.has(ref)))).toBe(true)
  } finally { await rm(directory, { recursive: true, force: true }) }
})
