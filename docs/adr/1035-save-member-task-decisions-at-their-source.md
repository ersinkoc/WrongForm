# ADR 1035 — Save member task decisions at their source

Status: Accepted

## Context

A workflow task and its response can be stored in an organization’s assigned database. Member roles, plugin permissions, and response encryption keys continue to come from the primary database.

## Decision

Apply member decisions and optional response edits in the assigned content transaction. Check task assignment, membership, and permissions against current primary records. Read and seal protected values through the primary key service. Use the existing pinned publication, revision checks, and task eligibility rules.

## Consequences

A decision, response edit, and follow-up work request commit together in the database that owns the run. The step continues to receive only ordinary response values.
