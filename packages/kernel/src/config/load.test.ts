import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadWrongformConfig } from './load.js'

const config = {
  publicUrl: 'https://forms.example.test', masterKey: Buffer.alloc(32).toString('base64'),
  database: { url: 'postgres://application@localhost/wrongform', poolSize: 4 },
  storage: { default: 'local' }, security: { sessionTtlHours: 7 },
}
const minimumEnv = {
  WRONGFORM_PUBLIC_URL: config.publicUrl, WRONGFORM_MASTER_KEY: config.masterKey,
  WRONGFORM_DATABASE_URL: config.database.url, WRONGFORM_STORAGE_DEFAULT: config.storage.default,
}

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wrongform-source '))
  await writeFile(join(directory, 'package.json'), '{"type":"module"}')
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

test('loads a typed default file and overrides individual fields from the environment', async () => {
  await writeFile(join(directory, 'wrongform.config.ts'), `const file: object = ${JSON.stringify(config)}; export default file;`)
  const result = await loadWrongformConfig({ directory, env: {
    WRONGFORM_DATABASE_POOL_SIZE: '12', WRONGFORM_DATABASE_PLATFORM_URL: 'postgres://platform@localhost/wrongform',
    WRONGFORM_SECURITY_MFA_REQUIRED_FOR_PLATFORM_ADMINS: 'false', WRONGFORM_SECURITY_TRUSTED_PROXIES: '["192.0.2.1"]',
    WRONGFORM_MODE: 'worker', WRONGFORM_PLUGINS: '[]', WRONGFORM_UNRELATED: 'ignored',
  } })
  expect(result).toEqual({ ...config, mode: 'worker', plugins: [],
    database: { ...config.database, poolSize: 12, platformUrl: 'postgres://platform@localhost/wrongform' },
    security: { sessionTtlHours: 7, mfaRequiredForPlatformAdmins: false, trustedProxies: ['192.0.2.1'] },
  })
})

test('supports an environment-only installation', async () => {
  expect(await loadWrongformConfig({ directory, env: { ...minimumEnv,
    WRONGFORM_SMTP_URL: 'smtp://example.test', WRONGFORM_SMTP_FROM: 'root@example.test',
    WRONGFORM_TELEMETRY_OTLP_ENDPOINT: 'https://telemetry.example.test',
  } })).toEqual({ ...config, database: { ...config.database, poolSize: 10 }, mode: 'all', plugins: [],
    security: { sessionTtlHours: 12, mfaRequiredForPlatformAdmins: true, trustedProxies: [] },
    smtp: { url: 'smtp://example.test', from: 'root@example.test' }, telemetry: { otlpEndpoint: 'https://telemetry.example.test' },
  })
})

test('requires a boolean opt-in for draft history retention', async () => {
  expect((await loadWrongformConfig({ directory, env: minimumEnv })).maintenance).toBeUndefined()
  const enable = { ...minimumEnv, WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }
  await expect(loadWrongformConfig({ directory, env: enable }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: true } })
  await expect(loadWrongformConfig({ directory, env: { ...enable, WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'invalid' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config_env' })
})

test('enables respondent record pruning independently of draft history', async () => {
  const read = (env: NodeJS.ProcessEnv) => loadWrongformConfig({ directory, env: { ...minimumEnv, ...env } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: true, pruneRespondentRecords: false } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_RESPONDENT_RECORDS: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: false, pruneRespondentRecords: true } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_ORPHAN_UPLOADS: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: false, pruneRespondentRecords: false, pruneOrphanUploads: true } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneOrphanUploads: false } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_RESPONDENT_RECORDS: 'invalid' }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config_env' })
})

test('selects only the explicit file and continues accepting extensionless JSON', async () => {
  await writeFile(join(directory, 'wrongform.config.ts'), 'throw new Error("Do not load the default");')
  const file = join(directory, 'distribution')
  await writeFile(file, JSON.stringify(config))
  expect(await loadWrongformConfig({ directory, file, env: {} })).toMatchObject(config)
  const typed = join(directory, 'selected.mts')
  await writeFile(typed, `export default ${JSON.stringify(config)};`)
  expect(await loadWrongformConfig({ directory, file: typed, env: {} })).toMatchObject(config)
})

test('rejects broken files even if the environment can provide a complete configuration', async () => {
  await expect(loadWrongformConfig({ directory, file: join(directory, 'missing.mts'), env: minimumEnv }))
    .rejects.toMatchObject({ code: 'validation.server_config_file' })
  const file = join(directory, 'wrongform.config.ts')
  await writeFile(file, 'throw new Error("private config content");')
  await expect(loadWrongformConfig({ directory, env: minimumEnv })).rejects.toMatchObject({
    code: 'validation.server_config_file', cause: undefined,
  })
  const scalar = join(directory, 'scalar.json')
  await writeFile(scalar, '[]')
  await expect(loadWrongformConfig({ directory, file: scalar, env: minimumEnv })).rejects.toMatchObject({
    code: 'validation.wrongform_config', details: { paths: [[]] },
  })
})

test('reports environment keys and schema paths without putting raw environment values in errors', async () => {
  for (const value of ['private pool token', '']) {
    await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_DATABASE_POOL_SIZE: value } }))
      .rejects.toMatchObject({ code: value === '' ? 'validation.wrongform_config' : 'validation.wrongform_config_env' })
  }
  for (const value of ['private JSON token', '']) {
    await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_PLUGINS: value } }))
      .rejects.toMatchObject({ code: 'validation.wrongform_config_env', message: 'Invalid WrongForm environment configuration',
        details: { variables: ['WRONGFORM_PLUGINS'] }, cause: undefined })
  }
  await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_MASTER_KEY: 'private master key' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config', message: 'Invalid WrongForm configuration',
      details: { paths: expect.arrayContaining([['masterKey']]) }, cause: undefined })
})
