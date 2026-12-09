# ADR 1108 — Verify organization scope in the packaged deployment

Status: Accepted

## Context

A user can belong to several organizations. The selected organization in each session defines the scope of ordinary management reads.

## Decision

Use the disposable deployment with one shared and one assigned organization. Give the fixture account both memberships. Exercise the normal form and response reads with each of its two scoped sessions and assert the behavior in both directions.

## Consequences

The tests protect a common multi-organization workflow using synthetic records. Their coverage includes the two record types on the packaging used for self-hosting.
