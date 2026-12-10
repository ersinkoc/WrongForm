# ADR 1287 — Isolate PostgreSQL HTTP latency checks in CI

Status: Accepted

## Context

The form library timing check failed at 303.6 ms on the workspace, status, and search filter in GitHub run 48578180977. The same check passed locally. The CI step used one test worker but ran after a long PostgreSQL and browser shard on the same runner.

## Decision

Run the existing submission and form library timings sequentially on a dedicated Linux runner. Start only PostgreSQL, prepare its schema and roles, and build the server and PostgreSQL test dependencies. Retain the same timing assertions, test cases and production HTTP routes. Include the query case and cursor stage in form-library timing failures.

## Consequences

Neither timing runs after the browser suite on the same host. The dedicated job starts independently of the integration shards. An over-budget page still fails the job at 300 ms.
