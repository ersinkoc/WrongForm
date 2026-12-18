# ADR 1538 — Sequence Linux browser traffic on one runner

Status: Accepted. Supersedes ADR 1479.

## Context

In CI run 50285628431, the Edge form-resume navigation errored with
`ERR_NETWORK_CHANGED` as the native Firefox suite was removing its
Compose network on the same runner. The browser fixtures have separate
Compose projects and share the runner network interfaces.

## Decision

Run the packaged Linux matrix and native Firefox sequentially in two
named steps on the same application image. The end of the matrix
includes its Compose cleanup. Run native Firefox after a matrix failure
to retain independent diagnostics. Each suite has its own time limit
and report upload. The deployment job requires both suites to pass.

## Consequences

The runner handles one browser fixture's network lifecycle at a time.
Both storage placements, all browser versions, and the published report
names remain part of the deployment check.
