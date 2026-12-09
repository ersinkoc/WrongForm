# ADR 1047 — Manage legal hold mutations on the assigned database

Status: Accepted

## Context

The form, response, and its legal hold history share a database. Hold reasons are private, and audit history stays on the installation’s primary database.

## Decision

Create or release the hold and save the creation receipt on the assigned database under the current primary session and permission. Synchronize a new response hold with its form’s archive operation. Record a minimal target event containing the protected resource type and ID, then append it to the primary audit chain with its source event key.

## Consequences

Manual removal observes current holds. A committed event can restore a missing primary audit entry without duplicating one that already exists. The private reason remains in the hold detail.
