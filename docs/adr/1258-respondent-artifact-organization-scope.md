# ADR 1258 — Verify respondent artifacts across organization domains

Status: Accepted

## Context

A PDF receipt is private to the submitting session and signed file.
Published media is shared by sessions on the referencing publication.

## Decision

Verify both policies on two organization domains with local private storage.
Exercise header and query receipt downloads, inline and signed media, and
the effect of revoking a receipt or quarantining an image.

## Consequences

The evidence distinguishes session ownership, publication membership, and
the scope of an issued file grant. The other organization keeps its access.
