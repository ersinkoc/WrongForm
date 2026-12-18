# ADR 1479 — Run independent Linux browser journeys concurrently

Status: Superseded by [ADR 1538](1538-sequence-linux-browser-traffic-on-one-runner.md).

## Context

The Compose deployment job runs the packaged Chrome, Edge, Playwright Firefox and WebKit matrix before the native Firefox current and previous release checks. The suites use the same local application image and create their own isolated Compose installations.

## Decision

Run the matrix and native Firefox suites in parallel within one CI step. Stream their logs with suite labels, wait for both, and fail if either fails. Keep both report files and the existing browser, placement and response checks. Start PDF measurements after the browser suites finish.

## Consequences

The deployment job can spend less time on independent browser work. Both suites remain required, and the PDF latency probe runs without concurrent browser fixtures.
