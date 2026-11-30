import postgres from 'postgres'
import type { ISql } from 'postgres'
import type { DatabaseDriver, SqlExecutor } from '@wrongform/kernel'

export * from './schema/index.js'
export * from './pg-boss.js'

function executor(connection: ISql): SqlExecutor {
  return {
    async query(statement, parameters) {
      return connection.unsafe(statement, parameters === undefined ? undefined : [...parameters])
    },
  }
}

export const postgresDriver: DatabaseDriver = ({ url, max }) => {
  const pool = postgres(url, { max, connection: { application_name: 'WrongForm', search_path: 'pg_catalog, core' } })
  return {
    ...executor(pool),
    async transaction(run) {
      const result = await pool.begin(async transaction => ({ value: await run(executor(transaction)) }))
      return result.value
    },
    close: () => pool.end(),
  }
}
