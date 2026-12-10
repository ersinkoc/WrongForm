# ADR 1203 — Map existing authorization integration evidence

Status: Accepted

## Context

The initial operation-level report binds seven named PostgreSQL cases to the packaged OpenAPI document. Platform administration, federation, privacy and other management surfaces already have integration cases with observed authorization behavior.

## Decision

Map the existing cases to the operations they actually call and check. Record the scenario each case supports. Where an integration test is parameterized by storage placement, keep the shared and assigned outcomes as distinct evidence. The report still requires each named case to pass in the same CI run.

## Consequences

Existing independent checks contribute to the release evidence. Operations with no matched test remain visible in the report, and the broader Phase 7 matrix remains a separate exit criterion.
