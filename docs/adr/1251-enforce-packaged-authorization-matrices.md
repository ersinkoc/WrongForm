# ADR 1251 — Enforce packaged authorization matrices

Status: Accepted

## Context

The operation evidence check requires a passing case per route. A feature
test can satisfy that check when a documented role matrix is missing.

## Decision

Check matrix evidence after uploading the packaged OpenAPI report. Require
the default organization role matrix on required routes, the platform
matrix on platform routes, and the directory matrix under the SCIM service
prefix. Resolve case references against the catalogue and report missing
matrix coverage by method, path and operation ID.

## Consequences

New routes in these categories need corresponding matrix evidence for CI
to pass. The other Phase 7 protocols retain their own acceptance criteria.
