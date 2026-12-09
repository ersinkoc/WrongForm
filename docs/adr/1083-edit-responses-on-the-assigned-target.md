# ADR 1083 — Edit responses on the assigned target

Status: Accepted

## Context

Public response edit links may belong to a response stored on a dedicated database. The shared copy may be stale, and new dedicated responses have no shared copy.

## Decision

Reserve a domain-separated digest of each new assigned receipt edit token on the primary. Resolve legacy links from retained rows, then revalidate the token, original publication, current workspace, edit window and revision against the live assignment. Keep validation data with the publication. Resolve encryption and record sensitive reads on the primary.

## Consequences

The token and URL format stay the same. A receipt retry can restore the locator. The locator grants no access to a response. Changes, scoped correction completion and their response events use the assigned transaction.
