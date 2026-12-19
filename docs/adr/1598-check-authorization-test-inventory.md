# ADR 1598 — Check the authorization test inventory

Status: Accepted

## Context

The OpenAPI authorization report maps each PostgreSQL case to a test
file and exact title. Renamed document tests passed without appearing
in the late CI report.

## Decision

Collect the database test inventory without running the tests in the
source CI job. Verify each PostgreSQL case against its unique file and
title. Keep the existing passing-result requirement for actual evidence.

## Consequences

Name drift fails in the source job before evidence aggregation. Tests
continue to run against PostgreSQL for acceptance of the release report.
