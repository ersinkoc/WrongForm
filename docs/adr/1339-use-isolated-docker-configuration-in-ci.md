# ADR 1339 — Use isolated Docker configuration in CI

Status: Accepted

## Context

The [latency job](https://github.com/ersinkoc/WrongForm/actions/runs/49900414416/job/153785510447) pulled PostgreSQL with an empty Docker client configuration and passed both measurements. Other public Docker Hub pulls still failed in [the same workflow](https://github.com/ersinkoc/WrongForm/actions/runs/49900414416).

## Decision

Share the configuration initialization across the Linux CI jobs that use public images. Each job creates an empty directory under the runner temporary directory and exports it as `DOCKER_CONFIG` for subsequent steps. Docker commands keep their existing registry, image names and failure behavior.

## Consequences

Compose, direct Docker pulls and builds use the isolated client configuration for the lifetime of those jobs. Registry availability remains a prerequisite. Release and publishing jobs retain their existing configuration.
