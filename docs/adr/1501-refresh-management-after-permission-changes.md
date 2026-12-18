# ADR 1501 — Refresh management after permission changes

Status: Accepted

## Context

The management application rechecks the account and organization on tab
activation and history restoration. An administrator can change organization
or workspace permissions while the identity and active organization stay the same.

## Decision

Compare the current profile's organization and workspace permission sets with
the sets that rendered the current shell. Ignore ordering. When they differ,
conceal the existing body and rebuild the shell from its normal profile request.

## Consequences

The existing lifecycle checks cover permission changes without adding polling.
The server still authorizes each operation independently.
