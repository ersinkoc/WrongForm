# ADR 1043 — Manage saved views on the assigned database

Status: Accepted

## Context

The inbox loads saved filters from the database that owns the form and responses. Its saved view controls need to use the same records.

## Decision

Read and write views and creation receipts on the verified assigned database. Resolve current membership, workspace state, permission, and plugin enablement on the primary. Keep ownership and ETag checks. Record the removal event with the view change and append its source-event reference to the primary audit chain.

## Consequences

The inbox immediately recognizes created or revised views. The primary audit consumer can recover a missing audit append from the committed target event without duplicating it.
