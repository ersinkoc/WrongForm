# ADR 1554 — Skip cancelled iOS runs in release evidence

Status: Accepted. Updates automatic selection in ADR 1508.

## Context

An automatically triggered iOS run completed for the candidate while a duplicate manual dispatch was cancelled. GitHub lists the cancelled dispatch first, so the release workflow did not download the successful run's report.

## Decision

Automatic iOS evidence uses the latest attempt for the candidate that was not cancelled. A newer active or failed attempt is still reported and leaves acceptance open. When all attempts were cancelled, report the latest cancellation. The downloader and verifier select the same run and require the artifact to identify both the candidate and the run.

## Consequences

A cancelled duplicate cannot hide a valid journey for the same candidate. Explicit manual-run selection and all iOS 16.0 journey checks remain in force.
