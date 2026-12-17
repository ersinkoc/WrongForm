# ADR 1366 — Start ecosystem development before final browser evidence

Status: Accepted

## Context

Phase 7 has a pending native desktop Safari 26 run. The available CI runners ship a different major. Waiting for the run also held back independent product work for Phase 8.

## Decision

Start Phase 8 implementation while the remaining Phase 7 browser evidence is pending. Keep the Phase 7 exit gate as a dependency of the Phase 8 release checklist.

## Consequences

The team can develop and verify ecosystem tasks now. The 1.0 release still requires the browser evidence specified in `00 §6`.
