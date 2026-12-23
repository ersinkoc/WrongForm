import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DatabasePool } from '@wrongform/kernel'
import postgres from 'postgres'
import type { Sql } from 'postgres'
import { postgresDriver } from './index.js'

interface TestDatabase {
  readonly pool: DatabasePool
  readonly url: string
  readonly connection: Sql
}

// Point the suite at a disposable server when the shared development disk is busy.
export const testDatabasePort = Number(process.env.WRONGFORM_TEST_DATABASE_PORT ?? 5432)

export async function withTestDatabase<Result>(run: (database: TestDatabase) => Promise<Result>, port = testDatabasePort): Promise<Result> {
  const url = new URL(`postgres://wrongform:wrongform@127.0.0.1:${port}/wrongform`)
  const admin = postgres(url.href, { max: 1 })
  const name = `wf_test_${randomUUID().replaceAll('-', '')}`
  try {
    await admin`CREATE DATABASE ${admin.identifier(name)}`
    url.pathname = name
    const pool = postgresDriver({ url: url.href, max: 5 })
    const connection = postgres(url.href, { max: 2 })
    try {
      return await run({ pool, url: url.href, connection })
    } finally {
      try {
        await Promise.all([pool.close(), connection.end()])
      } finally {
        await admin`DROP DATABASE ${admin.identifier(name)}`
      }
    }
  } finally {
    await admin.end()
  }
}

export async function createOutboxTables(pool: DatabasePool): Promise<void> {
  const migration = await readFile(new URL('../../kernel/migrations/0001_core.sql', import.meta.url), 'utf8')
  await pool.query('CREATE SCHEMA core')
  for (const name of ['outbox', 'event_consumptions']) {
    const sql = new RegExp(`^CREATE TABLE core\\.${name} \\(\\n[\\s\\S]+?^\\);`, 'm').exec(migration)?.[0]
    if (!sql) throw new Error(`Missing ${name} definition in the baseline migration`)
    await pool.query(sql)
  }
}
