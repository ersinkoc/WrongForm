#!/usr/bin/env node
import { PostgresJobQueue, postgresDraftSubscriber, postgresDriver, postgresOutboxSubscriber } from '@wrongform/postgres'
import { runWrongformCli } from '@wrongform/server/cli'

await runWrongformCli({
  driver: postgresDriver, queue: (url, reportFailure) => new PostgresJobQueue(url, reportFailure),
  subscribe: postgresOutboxSubscriber, subscribeDrafts: postgresDraftSubscriber,
})
