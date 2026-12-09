# ADR 1002 — Route respondent session start and reopen

Status: Accepted

## Context

A form session belongs to its published version and its assigned content database. A later request presents an opaque bearer credential and a session identifier.

## Decision

Start the session on the assigned database after checking the link there. For dedicated sessions, write a primary locator containing only the session and tenant identifiers before committing the target transaction. Return the credential only after both transactions complete. Resolve session reads and draft saves through the locator or the existing primary session, then verify the bearer digest and expiry on the assigned database. Read tenant settings and protected-value keys on the primary. A protected write on a separate database requires a previously committed key on the primary.

## Consequences

Existing credentials keep their format. The locator grants no access to the contents of the session. A failure during creation can leave an unissued target session that has no usable credential. An existing session remains bound to its first published version.
