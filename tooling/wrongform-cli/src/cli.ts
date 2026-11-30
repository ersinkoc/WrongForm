#!/usr/bin/env node
import { postgresDriver } from '@wrongform/postgres'
import { runWrongformCli } from '@wrongform/server/cli'

await runWrongformCli(postgresDriver)
