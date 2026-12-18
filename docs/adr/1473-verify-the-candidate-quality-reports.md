# ADR 1473 — Verify the candidate quality reports

Status: Accepted

## Context

Main CI retains runtime, engine, submission, PDF, accessibility and localization measurements. The candidate workflow currently leaves their review to the release checklist.

## Decision

Download the six reports from the selected main push run. Verify their commit and run identifiers, recompute the required percentiles, and check the recorded scenario coverage. Require matching application image IDs across the packaged probes and matching renderer IDs for the PDF probes. Record the results in the candidate report and require all six checks to pass.

## Consequences

A completed CI run needs its measurement artifacts to establish candidate quality. Capacity and other separately collected evidence remain part of the full release checklist.
