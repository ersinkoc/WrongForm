import postgres from 'postgres'
import type { ISql, TransactionSql } from 'postgres'
import type { DatabaseDriver, SqlExecutor } from '@wrongform/kernel'
import { databaseTransportUrl } from './database-transport.js'

export * from './pg-boss.js'

function executor(connection: ISql): SqlExecutor {
  return {
    async query(statement, parameters) {
      return connection.unsafe(statement, parameters === undefined ? undefined : [...parameters])
    },
  }
}

function transactionExecutor(connection: TransactionSql): SqlExecutor {
  return {
    ...executor(connection),
    async savepoint(run) {
      const result = await connection.savepoint(async nested => ({ value: await run(transactionExecutor(nested)) }))
      return result.value
    },
  }
}

export const postgresDriver: DatabaseDriver = ({ url, max, connectTimeoutSeconds }) => {
  const pool = postgres(databaseTransportUrl(url), { max, ...(connectTimeoutSeconds === undefined ? {} : { connect_timeout: connectTimeoutSeconds }),
    connection: { application_name: 'WrongForm', search_path: 'pg_catalog, core' } })
  return {
    ...executor(pool),
    async transaction(run) {
      const result = await pool.begin(async transaction => ({ value: await run(transactionExecutor(transaction)) }))
      return result.value
    },
    close: () => pool.end(),
  }
}
