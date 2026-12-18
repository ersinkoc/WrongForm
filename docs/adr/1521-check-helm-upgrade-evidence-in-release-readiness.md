# ADR 1521 — Check Helm upgrade evidence in release readiness

Status: Accepted

## Context

The Helm rehearsal workflow preserves its raw report and verification.
These artifacts are reviewed outside the automated candidate report.

## Decision

Accept an explicit Helm upgrade run ID from the same repository's main
branch. Require a completed successful rehearsal. Use the image references
from its successful verification and recheck the raw report against them
and the selected candidate commit. Require the Helm result for automated
acceptance.

## Consequences

Missing or unrelated evidence leaves acceptance open. The release reviewer
still checks that the selected registry images are the intended 0.x and
1.0 artifacts.
