import { readFile } from 'node:fs/promises'
import { argv, stderr } from 'node:process'
import { lintMigration } from './lint.ts'
import type { MigrationIssue } from './lint.ts'

const messages: Record<MigrationIssue['kind'], string> = {
  'drop-column': 'Dropping a column requires a contract migration.',
  'rename-column': 'Renaming a column requires a contract migration.',
  'change-column-type': 'Changing a column type in place requires a contract migration.',
  'add-required-column': 'Add a required column with a suitable default or backfill it before requiring it.',
}

const paths = argv.slice(2)
if (paths.length === 0 || paths.some(path => !path.endsWith('.sql'))) {
  stderr.write('Usage: pnpm migration:lint <file.sql> ...\n')
  process.exitCode = 2
} else {
  const results = await Promise.all(paths.map(async path => {
    try { return { path, issues: lintMigration(await readFile(path, 'utf8')) } }
    catch { return { path, issues: null } }
  }))
  for (const { path, issues } of results) {
    if (issues === null) {
      stderr.write(`Unable to read or inspect ${path}\n`)
      process.exitCode = 1
      continue
    }
    for (const { line, kind } of issues) {
      stderr.write(`${path}:${line} ${messages[kind]}\n`)
      process.exitCode = 1
    }
  }
}
