# ADR 1607 — Wait for PostgreSQL TCP in development Compose

Status: Accepted

## Context

On a fresh volume the PostgreSQL image uses a temporary Unix-socket
server for initialization. The Compose health check can succeed against
that server just before it shuts down, aborting CI database preparation.
[PostgreSQL image entrypoint](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh)

## Decision

Check PostgreSQL readiness via TCP on container loopback. Compose reports
the service healthy once the final server is accepting connections.

## Consequences

Local development and the CI jobs that share this Compose file wait for
the same server. The published address and database settings stay the same.
