# ADR 1199 — Scan packaged HTTP responses passively

Status: Accepted

## Context

The existing Compose smoke tests assert selected HTTP headers directly. The Phase 7 baseline also needs an independent passive check against the built application and a report tied to the CI run.

## Decision

Run the pinned ZAP Automation Framework image against the disposable Compose application. Use only a fixed set of anonymous GET requests and compare their status codes. The scanner joins a private network with only the test application and uses no installation credentials. Wait for passive analysis and retain the standard JSON report. Medium and high alerts and plan warnings or errors fail the check. Low and informational alerts remain visible in the report.

## Consequences

CI checks the anonymous installation, browser and API responses enumerated in the plan. Authorization inside application handlers, authenticated pages and transport-specific behavior remain covered by their own tests. The passive baseline does not close the Phase 7 authorization-matrix requirement.
