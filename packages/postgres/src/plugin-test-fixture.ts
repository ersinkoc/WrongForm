import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'

export const foundation = 'fixture-base'
export const middle = 'fixture-middle'
export const consumer = 'fixture-worker'
export const installations = [foundation, middle, consumer].map(id => ({ id, package: `@fixture/${id}`, version: '1.0.0', trust: 'platform' as const }))
export const configuration = v.strictObject({ host: v.string().min(1), limit: v.number().int().positive().default(1) })
export const secretValue = 'tenant-fixture-value'

export async function writeDistribution(directory: string) {
  const file = join(directory, 'wrongform.plugins.lock.json')
  const raw = await readFile(file, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '{"plugins":{}}'
    throw error
  })
  const existing = v.object({ plugins: v.record(v.unknown()) }).parse(JSON.parse(raw))
  const lock = Object.fromEntries(await Promise.all(installations.map(async ({ id, ...entry }) => {
    const dir = join(directory, 'node_modules', entry.package)
    const hasSettings = id === consumer
    const permissions = hasSettings ? ['http:routes', 'secrets'] : []
    const label = { en: 'Provider key' }
    const name = { en: id === foundation ? 'Fixture base' : id === middle ? 'Fixture middle' : 'Fixture configuration' }
    const config = hasSettings ? {
      config: configuration.toJSONSchema(), configScope: 'both', contributes: ['httpRoutes'],
      secrets: [{ name: 'provider-key', scope: 'tenant', label }, { name: 'fleet-key', scope: 'platform', label }],
    } : {}
    const code = hasSettings ? `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
      export const configSchema = v.strictObject({ host: v.string().min(1), limit: v.number().int().positive().default(1) });
      export default ({http, config, secrets}) => http.route('GET', '/evidence', async (_, {tenantId}) => {
        const current = await config.forTenant(tenantId);
        const secret = await secrets.get('provider-key');
        return Response.json({ limit: current.limit, secretSet: secret === ${JSON.stringify(secretValue)} });
      }, {auth: 'admin'});` : 'export default () => {};'
    await mkdir(join(dir, 'dist'), { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: entry.package, version: entry.version, type: 'module' }))
    await writeFile(join(dir, 'dist', 'server.js'), code)
    await writeFile(join(dir, 'dist', 'plugin.json'), JSON.stringify({ id, version: entry.version, trust: entry.trust,
      engine: '*', license: 'MIT', author: 'Fixture', displayName: name, description: { en: 'Browser test plugin' }, permissions,
      dependsOn: id === middle ? { [foundation]: '*' } : hasSettings ? { [middle]: '*' } : {},
      entries: { server: './server.js' }, integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` }, ...config,
    }))
    return [id, { ...entry, permissions }]
  })))
  await writeFile(file, JSON.stringify({ version: 1, plugins: { ...existing.plugins, ...lock } }))
}
