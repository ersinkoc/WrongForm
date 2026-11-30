import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const directory = new URL('packages/kernel/migrations/', root)
const migrations = readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, directory), 'utf8')).join('\n')
const checks = readFileSync(new URL('phase-1-rls.sql', import.meta.url), 'utf8')
const result = spawnSync('docker', [
  'compose', '-f', 'docker-compose.dev.yml', 'exec', '-T', 'postgres',
  'psql', '-X', '--quiet', '--set=ON_ERROR_STOP=1', '--username=wrongform', '--dbname=wrongform',
], {
  cwd: fileURLToPath(root),
  input: `BEGIN;\n${migrations}\n${checks}\nROLLBACK;\n`,
  stdio: ['pipe', 'inherit', 'inherit'],
})
if (result.error) throw result.error
if (result.status !== 0) process.exitCode = result.status ?? 1
else process.stdout.write('PostgreSQL Phase 1 migration and tenant isolation checks passed.\n')
