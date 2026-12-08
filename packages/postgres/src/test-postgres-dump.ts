import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)

export async function readPlainPostgresDump(connection: string): Promise<string> {
  const target = new URL(connection)
  const directory = await mkdtemp(join(tmpdir(), 'wf-plain-dump-test-'))
  try {
    const path = join(directory, 'dump.sql')
    await runFile('pg_dump', ['--format=plain', '--no-password', '--file', path], { env: {
      ...process.env, PGHOST: target.hostname, PGPORT: target.port, PGUSER: target.username,
      PGPASSWORD: target.password, PGDATABASE: target.pathname.slice(1),
    } })
    return await readFile(path, 'utf8')
  } finally { await rm(directory, { recursive: true, force: true }) }
}
