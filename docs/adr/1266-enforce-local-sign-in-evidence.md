# ADR 1266 — Require scoped local sign-in evidence in CI

Status: Accepted

## Context

The packaged password, email, and WebAuthn routes have dedicated tests
with independent accounts and browser sessions.

## Decision

Require operation-specific authorization matrices for these sign-in routes,
passkey enrollment and inventory, current profile, and tenant selection.
Use the mapped two-account browser or organization test for each operation.

## Consequences

A generic sign-in smoke or unrelated matrix cannot satisfy the scoped check.
Federation and installation setup retain their existing evidence rules.
