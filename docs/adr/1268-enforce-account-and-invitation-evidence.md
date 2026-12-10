# ADR 1268 — Require account and invitation scope evidence

Status: Accepted

## Context

The account suites cover password changes, personal sessions, passkey
revocation, and TOTP enrollment and removal in separate accounts.
Invitation delivery and redemption constrain membership to the issuing
organization.

## Decision

Verify independent successful invite redemption in both organizations
and cross-account TOTP rejection on live pending sessions. Require the
mapped account and invitation evidence for the packaged operations in CI.

## Consequences

The source tests prove both accepted and denied requests. An unrelated
sign-in result cannot satisfy a credential or membership operation.
