# ADR 1176 — Pin the PostgreSQL CI runner

Status: Accepted

## Context

The December 10, 2026 PostgreSQL workflow received an Ubuntu 26.04 hosted image through `ubuntu-latest`. The PDF dependency step refreshed an empty APT source set and the subsequent install had no candidates. The shard stopped before running tests.

## Decision

Run the two PostgreSQL shards on `ubuntu-24.04`, which has a signed `ubuntu.sources` layout in the supported image. Check that the source file exists before refreshing indexes and require a complete refresh from those sources. The editor shards continue using their existing runner label and fixture-based PDF output.

## Consequences

All six integration jobs remain enabled. The PostgreSQL runner label can be advanced once the signed source layout and PDF tools are verified on the replacement image.
