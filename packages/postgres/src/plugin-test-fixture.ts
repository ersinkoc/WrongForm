import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { v } from '@oxog/vld'

export const foundation = 'fixture-base'
export const middle = 'fixture-middle'
export const consumer = 'fixture-worker'
export const installations = [foundation, middle, consumer].map(id => ({ id, package: `@fixture/${id}`, version: '1.0.0', trust: 'platform' as const }))
export const configuration = v.strictObject({ host: v.string().min(1), limit: v.number().int().positive().default(1) })
export const secretValue = 'tenant-fixture-value'

async function mergeLock(directory: string, plugins: Record<string, unknown>) {
  const file = join(directory, 'wrongform.plugins.lock.json')
  const raw = await readFile(file, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '{"plugins":{}}'
    throw error
  })
  const existing = v.object({ plugins: v.record(v.unknown()) }).parse(JSON.parse(raw))
  await writeFile(file, JSON.stringify({ version: 1, plugins: { ...existing.plugins, ...plugins } }))
}

export async function writeNotificationFixture(directory: string, kind: 'email' | 'smtp' | 'sms' = 'email') {
  const sms = kind === 'sms'
  const id = kind === 'smtp' ? 'notify-smtp' : sms ? 'sms-fixture' : 'notify-fixture'
  const installation = { id, package: sms ? '@fixture/sms-notification' : '@fixture/notification', version: '1.0.0', trust: 'core' } as const
  const trace = join(directory, sms ? 'sms-notifications.jsonl' : 'notifications.jsonl')
  const root = join(directory, 'node_modules', installation.package)
  const dist = join(root, 'dist')
  const settings = kind === 'smtp'
    ? "url: v.string().refine(value => ['smtp:', 'smtps:'].includes(URL.parse(value)?.protocol))," : ''
  const schemas = sms
    ? 'configSchema: v.strictObject({ sender: v.string() }), recipientSchema: v.string().regex(/^\\+[1-9][0-9]{1,14}$/u)'
    : `configSchema: v.strictObject({ ${settings} from: v.email() }), recipientSchema: v.email()`
  const code = `import { appendFile } from 'node:fs/promises';
    import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
    export default ctx => ctx.notifyChannels.register({
      name: '${sms ? 'sms' : 'email'}', ${schemas},
      async send(message, config, { tenantId }) {
        await appendFile(${JSON.stringify(trace)}, JSON.stringify({ message, config, tenantId }) + '\\n');
        ${sms ? "if (message.to === '+12025550147') throw new Error('Private provider rejection: ' + message.to)" : ''}
        return { providerId: 'fixture' };
      },
    });`
  await mkdir(dist, { recursive: true })
  await Promise.all([
    writeFile(join(root, 'package.json'), JSON.stringify({ name: installation.package, version: installation.version, type: 'module' })),
    writeFile(join(dist, 'server.js'), code),
    writeFile(join(dist, 'plugin.json'), JSON.stringify({
      id, version: installation.version, trust: installation.trust, engine: '*', license: 'MIT', author: 'Fixture',
      displayName: { en: 'Notification fixture' }, description: { en: 'Notification fixture' }, permissions: [],
      contributes: ['notifyChannels'], entries: { server: './server.js' },
      integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` },
    })),
  ])
  await mergeLock(directory, { [id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] } })
  return { installation, trace }
}

export async function writeDistribution(directory: string) {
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
  await mergeLock(directory, lock)
}

export const approvalPluginId = 'fixture-permissions'
export const approvalDependentId = 'fixture-dependent'

export async function writeApprovalRelease(directory: string, version: string, upgrade = false) {
  const permissions = upgrade ? ['storage:own'] : []
  const plugins = [{ id: approvalPluginId, package: '@fixture/permissions', version, trust: 'platform' },
    { id: approvalDependentId, package: '@fixture/dependent', version, trust: 'platform' }] as const
  const trace = join(directory, 'trace.txt')
  for (const installation of plugins) {
    const provider = installation.id === approvalPluginId
    const root = join(directory, 'node_modules', installation.package)
    const dist = join(root, 'dist')
    await mkdir(dist, { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: installation.package, version, type: 'module' }))
    const code = `import { appendFile } from 'node:fs/promises';\nawait appendFile(${JSON.stringify(trace)}, ${JSON.stringify(`${installation.id}\n`)});\nexport default () => {};\n`
    await writeFile(join(dist, 'server.js'), code)
    await writeFile(join(dist, 'plugin.json'), JSON.stringify({ id: installation.id, version, trust: 'platform', engine: '*', license: 'MIT', author: 'Fixture',
      displayName: { en: 'Fixture' }, description: { en: 'Fixture' }, entries: { server: './server.js' },
      integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` }, permissions: provider ? permissions : [],
      dependsOn: provider ? {} : { [approvalPluginId]: '*' } }))
    if (provider && upgrade) {
      const migration = join(root, 'migrations', '0001_evidence.sql')
      await mkdir(dirname(migration), { recursive: true })
      await writeFile(migration, 'CREATE TABLE evidence (id integer PRIMARY KEY);')
    }
  }
  await mergeLock(directory, Object.fromEntries(plugins.map(({ id, ...installation }) =>
    [id, { ...installation, permissions: id === approvalPluginId ? permissions : [] }])))
  return { directory, plugins, trace }
}

export async function writeDashboardPdfFixture(directory: string) {
  const installation = { id: 'pdf-chromium', package: '@fixture/dashboard-pdf', version: '1.0.0', trust: 'core' } as const
  const root = join(directory, 'node_modules', installation.package)
  const dist = join(root, 'dist')
  const code = `import { v } from ${JSON.stringify(import.meta.resolve('@oxog/vld'))};
    import { chromium } from ${JSON.stringify(import.meta.resolve('@playwright/test'))};
    export default ctx => ctx.pdfRenderers.register({
      name: 'chromium', configSchema: v.strictObject({}),
      async render(input) {
        const browser = await chromium.launch();
        try {
          const page = await browser.newPage({ javaScriptEnabled: false, offline: true });
          await page.setContent(input.html);
          return await page.pdf({ format: input.paper, landscape: input.orientation === 'landscape' });
        } finally { await browser.close(); }
      }
    });`
  await mkdir(dist, { recursive: true })
  await Promise.all([
    writeFile(join(root, 'package.json'), JSON.stringify({ name: installation.package, version: installation.version, type: 'module' })),
    writeFile(join(dist, 'server.js'), code),
    writeFile(join(dist, 'plugin.json'), JSON.stringify({
      id: installation.id, version: installation.version, trust: installation.trust, engine: '*', license: 'MIT', author: 'Fixture',
      displayName: { en: 'Dashboard PDF fixture' }, description: { en: 'Local Chromium PDF for the SMTP fixture' },
      permissions: [], contributes: ['pdfRenderers'], entries: { server: './server.js' },
      integrity: { server: `sha256-${createHash('sha256').update(code).digest('base64')}` },
    })),
  ])
  await mergeLock(directory, { [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] } })
  return installation
}
