# ADR 1275 — Verify the packaged passive baseline report

Status: Accepted

## Context

The fixed Compose passive plan verifies expected HTTP statuses and
reports findings. The release evidence also needs to show that the
copied report represents the expected fixture and response coverage.

## Decision

Validate the JSON report after copying it from the pinned ZAP image.
Require the Compose fixture origin, eight observed endpoints and an
all-GET method summary. Check the report for medium and high findings.
The scanner exit status still applies and CI retains the raw report.

## Consequences

An incomplete or unexpected report cannot satisfy the passive baseline.
A report with zero alerts can pass when its coverage evidence is present.
The existing fixed request plan and Phase 7 exit criteria stay in force.
