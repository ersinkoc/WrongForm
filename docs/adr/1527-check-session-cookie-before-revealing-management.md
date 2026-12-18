# ADR 1527 — Check the session cookie before revealing management

Status: Accepted

## Context

A restored management document stays hidden while it requests the
profile. The active browser credential can change before that response
arrives, even when the response describes the previous profile.

## Decision

Compare the current CSRF cookie with the document's original one before
starting a probe and again before using its response. If it changed,
keep the document hidden and reload the management session through the
existing profile path.

## Consequences

Responses from the old session cannot reveal a cached management view
after a credential rotation. A matching cookie and profile still let the
existing document return without a reload.
