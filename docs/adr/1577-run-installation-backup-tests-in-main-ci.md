# ADR 1577 — Run installation backup tests in main CI

Status: Accepted

## Context

The PostgreSQL shard exercises backup metadata but skips CLI scenarios that
require `pg_dump` and `pg_restore`. The current PostgreSQL test image already
contains both clients at the same version as the database.

## Decision

Run the four installation backup scenarios in the first PostgreSQL shard.
Use client containers from the image of its running database. The clients
keep their CLI arguments, see only the private temporary test directory, and
connect to the same loopback test database as the CLI.

## Consequences

Main CI checks the real archive creation, restore and verification paths.
The job needs no separately downloaded PostgreSQL client or application image.
