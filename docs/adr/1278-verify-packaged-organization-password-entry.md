# ADR 1278 — Verify organization password entry in packaged browsers

Status: Accepted

## Context

The shared and assigned database smoke tests open the editor using a
test-issued session. That skips the browser's organization sign-in and
selection flow.

## Decision

Use a regular fixture organization account to enter both placements
through their organization-specific password links. Confirm the
organization, check the selected profile, open Forms and load the editor.
Keep the existing scoped sessions for the other delivery assertions.

## Consequences

The packaged browser check exercises authentication, organization
selection and plugin loading together. The fixture exists only in the
disposable test installation.
