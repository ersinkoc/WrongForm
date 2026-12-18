# ADR 1551 — Verify packaged Linux browser release reports

Status: Accepted

## Context

The Linux browser suites now run separately from Compose. Their JSON artifacts record browser versions, database placement, stored submissions and the Docker image ID, but the release report currently relies on the overall CI result for Linux coverage.

## Decision

Read both Linux reports from the candidate's main CI run. Verify complete, unique coverage of both database placements and consecutive major versions of Chrome, Edge and native Firefox. Compare both image IDs with the application image identified in the candidate's packaged PDF report. Record the browser versions and number of scenarios in the release report.

## Consequences

An incomplete or mismatched report leaves candidate acceptance open. Existing reports from before the runner split use the same schema and can be verified without rerunning the browser suites. Linux WebKit complements the matrix and does not count toward the native Safari gate.
