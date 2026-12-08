import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const directory = new URL('packages/kernel/migrations/', root)
const migrations = readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, directory), 'utf8')).join('\n')
const coreTables = Array.from(migrations.matchAll(/^CREATE TABLE core\.([a-z][a-z0-9_]*) \(/gmu), match => match[1]).sort()
const expectedTables = `SET LOCAL wrongform.test_core_tables = '${coreTables.join(',')}';`
// Roles belong to the whole cluster and must exist before parallel tests migrate independent databases.
const baseline = readFileSync(new URL('0001_core.sql', directory), 'utf8')
const schemaStart = baseline.indexOf('CREATE SCHEMA core AUTHORIZATION')
if (schemaStart < 0) throw new Error('Missing core schema boundary in the baseline migration')
const roles = baseline.slice(0, schemaStart)
const checks = readFileSync(new URL('phase-1-rls.sql', import.meta.url), 'utf8')
const database = `wf_preflight_${randomUUID().replaceAll('-', '')}`

function execute(databaseName: string, input: string) {
  const result = spawnSync('docker', [
    'compose', '-f', 'docker-compose.dev.yml', 'exec', '-T', 'postgres',
    'psql', '-X', '--quiet', '--set=ON_ERROR_STOP=1', '--username=wrongform', `--dbname=${databaseName}`,
  ], { cwd: fileURLToPath(root), input, stdio: ['pipe', 'inherit', 'inherit'] })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`PostgreSQL test preparation exited with ${result.status ?? result.signal}`)
}

execute('postgres', `CREATE DATABASE ${database} TEMPLATE template0;`)
try {
  execute(database, `BEGIN;\n${roles}\nCOMMIT;\nBEGIN;\n${migrations}\n${expectedTables}\n${checks}\nROLLBACK;\n`)
} finally {
  execute('postgres', `DROP DATABASE ${database};`)
}
process.stdout.write('PostgreSQL core migration and tenant isolation checks passed.\n')
