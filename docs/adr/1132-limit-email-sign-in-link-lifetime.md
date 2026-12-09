# ADR 1132 — Limit email sign-in links to ten minutes

Status: Accepted

## Context

Email sign-in links were issued for fifteen minutes. ASVS 5.0.0 V6.5.5 sets a ten-minute maximum for out-of-band authentication tokens.

## Decision

Issue links for ten minutes and record their database issuance time. After locking the token, check the earlier of its stored expiration and the end of ten minutes from issuance. For older records without an issuance time, subtract five minutes from the original fifteen-minute expiration. Give the browser confirmation cookie a ten-minute maximum age. The link still requires explicit confirmation and can be consumed only once.

## Consequences

An upgrade may shorten a link already delivered by email. The user can request a new link. Opening a confirmation page never extends the database deadline. The migration adds an optional column with a default for new inserts and leaves historical rows readable.
