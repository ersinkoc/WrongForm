# ADR 0985 — Copy tenant script versions to a dedicated database

Status: Accepted

## Context

An active script points to a source version, and each version refers back to its script. Published forms pin source hashes and can continue to use an earlier version.

## Decision

`copy-scripts --offline` copies only the selected tenant's scripts and every retained version. Keep status, source text, source hashes and version numbers. Make the active-version foreign key deferrable with immediate checks by default. The target copy defers that single constraint and validates it before committing.

## Consequences

Normal writes continue to validate the active version immediately. An inconsistent target aborts the transaction. Staging copies source code as stored data and leaves execution to the existing script host.
