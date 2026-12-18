# ADR 1469 — Require Google Sheets default role evidence

Status: Accepted

## Context

The Google Sheets consent and mapping tests exercise the tenant boundary and the OAuth lifecycle using a customized role. The packaged OpenAPI gate also requires evidence for the five default organization roles.

## Decision

Use the real PostgreSQL roles, browser sessions and HTTP handlers in two organizations. Verify that owners complete their own consent and configure a mapping using each organization's separate spreadsheet. Verify denials for other roles, unauthenticated requests and cross-organization form access. Keep the consent lifecycle proof and map the passing role matrix to all six packaged operations.

## Consequences

CI checks which default roles can use the integration as well as the existing session and tenant constraints. The provider fixture keeps the check independent of Google accounts.
