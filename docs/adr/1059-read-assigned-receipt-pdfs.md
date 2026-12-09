# ADR 1059 — Read assigned receipt PDFs

Status: Accepted

## Context

A participant can request a response receipt after the session and its document have moved to an assigned database.

## Decision

Resolve the existing session location and check the bearer digest, session expiry, response, and document on the verified content database. Recheck the primary organization and workspace. Repeat these checks when redeeming the existing signed download grant.

## Consequences

Archived PDF access continues after assignment. Revocation, expiry, or workspace archival ends access even if a download grant still has time remaining.
