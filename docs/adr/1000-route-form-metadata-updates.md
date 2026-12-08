# ADR 1000 — Route form metadata updates

Status: Accepted

## Context

The form metadata endpoints read the assigned database. A metadata update has to check the revision and write to that same database to keep the editor and API consistent.

## Decision

Reuse the verified tenant content connection for the form metadata update. Lock the primary placement record before opening the writable tenant transaction on the target. Verify the target's reservation and active tenant row. Look up the actor and permissions on the primary. Check the current and requested workspace on the primary. Validate the form revision and its workspace and theme references in the target transaction.

## Consequences

Shared tenants update the primary form record. A dedicated tenant updates its assigned copy, and a retry with a stale revision is rejected. An unavailable target returns a service-unavailable error. The source copy remains available during the cutover work.
