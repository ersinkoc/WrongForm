# ADR 1428 — Share the CI PostgreSQL image

Status: Accepted

## Context

The PostgreSQL and browser job [hit Docker Hub's anonymous pull limit](https://github.com/ersinkoc/WrongForm/actions/runs/50126696576/job/154562834821) before its tests started. Several CI jobs need the same official image.

## Decision

Prepare an archive of the configured Compose PostgreSQL image on one Linux x64 runner. Use an exact GitHub Actions cache key based on the Compose file, architecture, and UTC date. Only main pushes populate the day’s cache. On a miss or unusable archive, pull the configured tag from its existing registry.

Distribute a fresh archive by artifact ID within the workflow run and reuse a warm archive by its exact cache key. Consumers verify the archive checksum before loading and check the platform of the resulting image. The development Compose CI jobs use the loaded image with `--pull never`.

## Consequences

The database, HTTP latency, deployment, dedicated database and federation jobs share one image and start their own fixtures. A cold run still requires one successful pull. A warm run can start those fixtures without a PostgreSQL registry request.
