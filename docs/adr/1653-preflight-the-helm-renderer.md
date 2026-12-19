# ADR 1653 — Preflight the Helm renderer

Status: Accepted

## Context

The split-workload upgrade rehearsal starts a database and both
application versions before discovering that Chromium cannot launch on
the node. The same renderer image can work under a different runtime.

## Decision

Provide a standalone Kind renderer check using the chart's deployment,
service and network policy in a disposable restricted namespace. Require
the bundled production startup command and its PDF and raster checks. If Chromium
reports that no usable sandbox is available, log one fixed diagnostic.
The preflight and the upgrade rehearsal share the log allowlist.

## Consequences

Operators can check a node and image without installation credentials or
a database. The result covers renderer readiness. The complete document
journey and upgrade remain separate release checks.
