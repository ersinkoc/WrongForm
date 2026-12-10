# ADR 1217 — Verify default API key and audit permissions

Status: Accepted

## Context

API key administration and audit access are independent organization permissions. An issued key also has its own granted scopes and does not inherit workspace or management access from the issuer.

## Decision

Use the default-role integration fixture to verify key administration and audit reads in two organizations. Issue fixture keys through the application with form-read scope, verify their allowed use, and verify that revocation removes access.

## Consequences

The release evidence covers session authority, scoped credential use, audit visibility and administrative revocation against the same organization fixtures.
