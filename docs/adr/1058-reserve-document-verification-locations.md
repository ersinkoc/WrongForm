# ADR 1058 — Reserve document verification locations

Status: Accepted

## Context

A PDF produced after assignment has no primary archive row. The verification route needs a stable global code and must check the exact current document.

## Decision

Keep a unique verification code for each organization and document in a primary location table. Backfill existing codes and register legacy inserts under the same uniqueness rules. Reserve new codes before rendering so retries reuse the code. Load the exact document and code from the current content database.

## Consequences

Both copied and newly assigned documents can have public verification URLs. An unfinished job's reserved code grants no access. The primary table contains only the code and its destination identifiers.
