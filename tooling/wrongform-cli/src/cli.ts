#!/usr/bin/env node
import { PostgresJobQueue, postgresDriver, postgresOutboxSubscriber, postgresRealtimeSubscriber } from '@wrongform/postgres/runtime'
import { runWrongformCli } from '@wrongform/server/cli'

await runWrongformCli({
  driver: postgresDriver, queue: (url, reportFailure) => new PostgresJobQueue(url, reportFailure),
  subscribe: postgresOutboxSubscriber, realtime: postgresRealtimeSubscriber,
})
