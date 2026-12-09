# ADR 1028 — Subscribe to assigned form changes

Status: Accepted

## Context

The realtime gateway listens for form changes on the primary database. Forms assigned to a dedicated database commit draft changes and response counters there.

## Decision

Resolve database placement on the primary when an organization connects. Subscribe to form changes on its verified assigned database and deliver those signals to connections for that assignment. Read each response counter and draft revision from the assigned database using the current primary permissions.

## Consequences

Dedicated organizations receive the changes their editors and respondents commit. An unavailable target affects its own realtime connections. Presence continues to use the installation’s existing shared transport.
