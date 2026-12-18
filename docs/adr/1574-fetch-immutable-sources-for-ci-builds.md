# ADR 1574 — Fetch immutable sources for CI builds

Status: Accepted

## Context

Git transport errors stopped both image preparation jobs and the recorded
builder evaluation before they could read source files. These jobs build from
a single source tree without using Git history.

## Decision

On a push to main, let those three jobs fetch the GitHub source archive at
the workflow's full commit SHA. Check the commit recorded in the archive
before extracting it into the job workspace. If the archive step fails, use
the pinned Git checkout. Pull requests continue to use Git checkout.

## Consequences

The jobs can obtain the same source through two GitHub endpoints. Image
revision labels and the required CI checks keep their existing contracts.
